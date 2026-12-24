import { randomUUID } from 'node:crypto';
import net from 'node:net';
import tls from 'node:tls';
import { Injectable, Logger, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common';
import { type Observable, Subject } from 'rxjs';
import {
  type DomainStatusEvent,
  EventBusService,
  type PublishStatusEventInput,
} from './event-bus.interface.js';

const DEFAULT_CHANNEL = 'allgo:events';

function encodeRespCommand(args: string[]): string {
  const parts = [`*${args.length}\r\n`];
  for (const arg of args) {
    const byteLength = Buffer.byteLength(arg, 'utf8');
    parts.push(`$${byteLength}\r\n${arg}\r\n`);
  }
  return parts.join('');
}

function parseRespMessages(buffer: Buffer): { messages: string[][]; rest: Buffer } {
  const messages: string[][] = [];
  let offset = 0;

  while (offset < buffer.length) {
    const startOffset = offset;
    const prefix = buffer[offset];
    if (prefix === 0x2d /* '-' */) {
      const lineEnd = buffer.indexOf('\r\n', offset);
      if (lineEnd === -1) break;
      const errMsg = buffer.subarray(offset + 1, lineEnd).toString('utf8');
      messages.push(['__redis_error__', errMsg]);
      offset = lineEnd + 2;
      continue;
    }
    if (prefix !== 0x2a /* '*' */) {
      const lineEnd = buffer.indexOf('\r\n', offset);
      if (lineEnd === -1) break;
      offset = lineEnd + 2;
      continue;
    }

    const headerEnd = buffer.indexOf('\r\n', offset);
    if (headerEnd === -1) break;

    const count = Number.parseInt(buffer.subarray(offset + 1, headerEnd).toString('utf8'), 10);
    if (!Number.isFinite(count) || count < 0) {
      offset = headerEnd + 2;
      continue;
    }

    offset = headerEnd + 2;
    const items: string[] = [];
    let incomplete = false;

    for (let i = 0; i < count; i++) {
      if (offset >= buffer.length) {
        incomplete = true;
        break;
      }
      const itemPrefix = buffer[offset];
      const itemLineEnd = buffer.indexOf('\r\n', offset);
      if (itemLineEnd === -1) {
        incomplete = true;
        break;
      }

      if (itemPrefix === 0x24 /* '$' */) {
        const len = Number.parseInt(buffer.subarray(offset + 1, itemLineEnd).toString('utf8'), 10);
        if (len === -1) {
          items.push('');
          offset = itemLineEnd + 2;
          continue;
        }
        const dataStart = itemLineEnd + 2;
        const dataEnd = dataStart + len;
        if (dataEnd + 2 > buffer.length) {
          incomplete = true;
          break;
        }
        items.push(buffer.subarray(dataStart, dataEnd).toString('utf8'));
        offset = dataEnd + 2;
      } else if (itemPrefix === 0x3a /* ':' */ || itemPrefix === 0x2b /* '+' */) {
        items.push(buffer.subarray(offset + 1, itemLineEnd).toString('utf8'));
        offset = itemLineEnd + 2;
      } else {
        items.push(buffer.subarray(offset, itemLineEnd).toString('utf8'));
        offset = itemLineEnd + 2;
      }
    }

    if (incomplete) {
      offset = startOffset;
      break;
    }

    messages.push(items);
  }

  return {
    messages,
    rest: offset > 0 ? buffer.subarray(offset) : buffer,
  };
}

@Injectable()
export class RedisEventBusService extends EventBusService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(RedisEventBusService.name);
  private readonly subject = new Subject<DomainStatusEvent>();
  private readonly pendingPublishes: string[] = [];
  private pubSocket: net.Socket | tls.TLSSocket | null = null;
  private subSocket: net.Socket | tls.TLSSocket | null = null;
  private subBuffer: Buffer = Buffer.alloc(0);
  private pubReconnectTimer: NodeJS.Timeout | null = null;
  private subReconnectTimer: NodeJS.Timeout | null = null;
  private keepaliveTimer: NodeJS.Timeout | null = null;
  private pubAttempt = 0;
  private subAttempt = 0;
  private initialized = false;
  private destroyed = false;

  constructor(
    private readonly redisUrl: string,
    private readonly channel: string = DEFAULT_CHANNEL,
  ) {
    super();
  }

  onModuleInit(): void {
    if (this.initialized || this.destroyed) return;
    this.initialized = true;
    this.connectPublisher();
    this.connectSubscriber();
    this.keepaliveTimer = setInterval(() => {
      if (this.pubSocket && !this.pubSocket.destroyed && this.pubSocket.writable) {
        this.pubSocket.write(encodeRespCommand(['PING']));
      }
      if (this.subSocket && !this.subSocket.destroyed && this.subSocket.writable) {
        this.subSocket.write(encodeRespCommand(['PING']));
      }
    }, 30_000);
    this.keepaliveTimer.unref?.();
  }

  onModuleDestroy(): void {
    this.destroyed = true;
    if (this.keepaliveTimer) clearInterval(this.keepaliveTimer);
    if (this.pubReconnectTimer) clearTimeout(this.pubReconnectTimer);
    if (this.subReconnectTimer) clearTimeout(this.subReconnectTimer);
    this.pubSocket?.destroy();
    this.subSocket?.destroy();
    this.pubSocket = null;
    this.subSocket = null;
    this.subject.complete();
  }

  publish(input: PublishStatusEventInput): void {
    const event: DomainStatusEvent = {
      ...input,
      id: input.id ?? randomUUID(),
      occurredAt: input.occurredAt ?? new Date().toISOString(),
    };
    const frame = encodeRespCommand(['PUBLISH', this.channel, JSON.stringify(event)]);

    if (this.pubSocket && !this.pubSocket.destroyed && this.pubSocket.writable) {
      this.pubSocket.write(frame);
      return;
    }

    if (this.pendingPublishes.length < 500) {
      this.pendingPublishes.push(frame);
    } else {
      this.logger.warn(
        `Redis event bus pending publish queue full (500); dropping event ${event.eventType} (${event.id})`,
      );
    }
  }

  stream(): Observable<DomainStatusEvent> {
    return this.subject.asObservable();
  }

  private createSocket(): net.Socket | tls.TLSSocket {
    const parsed = new URL(this.redisUrl);
    const port = Number(parsed.port || (parsed.protocol === 'rediss:' ? 6380 : 6379));
    const host = parsed.hostname || '127.0.0.1';

    if (parsed.protocol === 'rediss:') {
      const socket = tls.connect({ host, port, servername: host });
      socket.setKeepAlive(true, 15_000);
      return socket;
    }
    const socket = net.createConnection({ host, port });
    socket.setKeepAlive(true, 15_000);
    return socket;
  }

  private sendAuthAndSelect(socket: net.Socket | tls.TLSSocket): void {
    const parsed = new URL(this.redisUrl);
    if (parsed.password) {
      const password = decodeURIComponent(parsed.password);
      if (parsed.username) {
        socket.write(encodeRespCommand(['AUTH', decodeURIComponent(parsed.username), password]));
      } else {
        socket.write(encodeRespCommand(['AUTH', password]));
      }
    }
    const db = parsed.pathname.replace(/^\//, '');
    if (db && /^\d+$/.test(db) && db !== '0') {
      socket.write(encodeRespCommand(['SELECT', db]));
    }
  }

  private connectPublisher(): void {
    if (this.destroyed) return;
    const socket = this.createSocket();
    this.pubSocket = socket;

    socket.on('connect', () => {
      this.pubAttempt = 0;
      this.sendAuthAndSelect(socket);
      while (this.pendingPublishes.length > 0 && socket.writable) {
        const frame = this.pendingPublishes.shift();
        if (frame) socket.write(frame);
      }
    });

    socket.on('error', (err) => {
      this.logger.warn(`Redis publisher socket error: ${err.message}`);
    });

    socket.on('close', () => {
      if (this.pubSocket === socket) {
        this.pubSocket = null;
      }
      this.scheduleReconnect('pub');
    });
  }

  private connectSubscriber(): void {
    if (this.destroyed) return;
    const socket = this.createSocket();
    this.subSocket = socket;
    this.subBuffer = Buffer.alloc(0);

    socket.on('connect', () => {
      this.subAttempt = 0;
      this.sendAuthAndSelect(socket);
      socket.write(encodeRespCommand(['SUBSCRIBE', this.channel]));
    });

    socket.on('data', (chunk: Buffer) => {
      this.subBuffer = Buffer.concat([this.subBuffer, chunk]);
      const { messages, rest } = parseRespMessages(this.subBuffer);
      this.subBuffer = rest;

      for (const msg of messages) {
        if (msg[0] === '__redis_error__') {
          this.logger.warn(`Redis subscriber protocol error: ${msg[1]}`);
          continue;
        }
        if (msg[0] === 'message' && msg[1] === this.channel && msg[2]) {
          try {
            const event = JSON.parse(msg[2]) as DomainStatusEvent;
            this.subject.next(event);
          } catch (err) {
            this.logger.warn(
              `Failed to parse Redis event payload: ${err instanceof Error ? err.message : 'unknown error'}`,
            );
          }
        }
      }
    });

    socket.on('error', (err) => {
      this.logger.warn(`Redis subscriber socket error: ${err.message}`);
    });

    socket.on('close', () => {
      if (this.subSocket === socket) {
        this.subSocket = null;
      }
      this.scheduleReconnect('sub');
    });
  }

  private scheduleReconnect(role: 'pub' | 'sub'): void {
    if (this.destroyed) return;
    const attempt = role === 'pub' ? ++this.pubAttempt : ++this.subAttempt;
    const delayMs = Math.min(30_000, 250 * 2 ** Math.min(attempt, 7));

    if (role === 'pub') {
      if (this.pubReconnectTimer) clearTimeout(this.pubReconnectTimer);
      this.pubReconnectTimer = setTimeout(() => this.connectPublisher(), delayMs);
    } else {
      if (this.subReconnectTimer) clearTimeout(this.subReconnectTimer);
      this.subReconnectTimer = setTimeout(() => this.connectSubscriber(), delayMs);
    }
  }
}
