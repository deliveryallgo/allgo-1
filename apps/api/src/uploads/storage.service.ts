import { BadRequestException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { GetObjectCommand, PutObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { getServerEnv } from '@org/env';
import { createReadStream } from 'node:fs';
import { mkdir, readFile, stat, writeFile } from 'node:fs/promises';
import { dirname, resolve, sep } from 'node:path';
import type { Readable } from 'node:stream';

function inferContentTypeFromKey(key: string): string {
  const ext = key.split('.').pop()?.toLowerCase();
  if (ext === 'png') return 'image/png';
  if (ext === 'webp') return 'image/webp';
  if (ext === 'gif') return 'image/gif';
  if (ext === 'heic') return 'image/heic';
  if (ext === 'heif') return 'image/heif';
  if (ext === 'avif') return 'image/avif';
  if (ext === 'jpg' || ext === 'jpeg') return 'image/jpeg';
  return 'application/octet-stream';
}

async function streamToBuffer(stream: Readable): Promise<Buffer> {
  const chunks: Buffer[] = [];
  for await (const chunk of stream) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk as Uint8Array));
  }
  return Buffer.concat(chunks);
}

@Injectable()
export class StorageService {
  private readonly logger = new Logger(StorageService.name);
  private s3Client: S3Client | null = null;

  private resolveLocalPath(key: string): string {
    const baseDir = resolve(process.cwd(), 'uploads');
    const target = resolve(baseDir, key);
    if (target !== baseDir && !target.startsWith(`${baseDir}${sep}`)) {
      throw new BadRequestException('Invalid storage key');
    }
    return target;
  }

  private getS3Client(): S3Client {
    if (this.s3Client) {
      return this.s3Client;
    }

    const env = getServerEnv();
    this.s3Client = new S3Client({
      region: env.S3_REGION || 'us-east-1',
      ...(env.S3_ENDPOINT ? { endpoint: env.S3_ENDPOINT, forcePathStyle: true } : {}),
      credentials: {
        accessKeyId: env.S3_ACCESS_KEY_ID,
        secretAccessKey: env.S3_SECRET_ACCESS_KEY,
      },
    });
    return this.s3Client;
  }

  private assertAndCheckS3(): boolean {
    const env = getServerEnv();
    if (env.STORAGE_PROVIDER !== 's3') {
      return false;
    }
    const missing: string[] = [];
    if (!env.STORAGE_BUCKET) missing.push('STORAGE_BUCKET');
    if (!env.S3_ACCESS_KEY_ID) missing.push('S3_ACCESS_KEY_ID');
    if (!env.S3_SECRET_ACCESS_KEY) missing.push('S3_SECRET_ACCESS_KEY');
    if (missing.length > 0) {
      throw new Error(
        `STORAGE_PROVIDER=s3 is configured but missing required credentials: ${missing.join(', ')}. Refusing to fall back to local disk.`,
      );
    }
    return true;
  }

  async uploadObject(params: {
    key: string;
    body: Buffer;
    contentType: string;
    viewPath: string;
    originUrl: string;
    isPrivate?: boolean;
  }): Promise<{ key: string; url: string; provider: 's3' | 'local' }> {
    const env = getServerEnv();

    if (this.assertAndCheckS3()) {
      const client = this.getS3Client();
      await client.send(
        new PutObjectCommand({
          Bucket: env.STORAGE_BUCKET,
          Key: params.key,
          Body: params.body,
          ContentType: params.contentType,
        }),
      );

      const url =
        params.isPrivate !== true && env.S3_PUBLIC_URL
          ? `${env.S3_PUBLIC_URL.replace(/\/$/, '')}/${params.key}`
          : `${params.originUrl}${params.viewPath}`;

      this.logger.log(`Uploaded ${params.key} to S3 bucket ${env.STORAGE_BUCKET}`);
      return { key: params.key, url, provider: 's3' };
    }

    const localPath = this.resolveLocalPath(params.key);
    await mkdir(dirname(localPath), { recursive: true });
    await writeFile(localPath, params.body);

    const url = `${params.originUrl}${params.viewPath}`;
    this.logger.log(`Uploaded ${params.key} to local storage`);
    return { key: params.key, url, provider: 'local' };
  }

  async readObject(key: string): Promise<{ buffer: Buffer; contentType: string }> {
    const env = getServerEnv();

    if (this.assertAndCheckS3()) {
      try {
        const client = this.getS3Client();
        const result = await client.send(
          new GetObjectCommand({
            Bucket: env.STORAGE_BUCKET,
            Key: key,
          }),
        );
        if (!result.Body) {
          throw new NotFoundException('File not found');
        }
        const buffer = await streamToBuffer(result.Body as Readable);
        return {
          buffer,
          contentType: result.ContentType || 'application/octet-stream',
        };
      } catch {
        throw new NotFoundException('File not found');
      }
    }

    try {
      const localPath = this.resolveLocalPath(key);
      const buffer = await readFile(localPath);
      return { buffer, contentType: inferContentTypeFromKey(key) };
    } catch {
      throw new NotFoundException('File not found');
    }
  }

  async readObjectStream(
    key: string,
  ): Promise<{ stream: Readable; contentType: string; contentLength?: number }> {
    const env = getServerEnv();

    if (this.assertAndCheckS3()) {
      try {
        const client = this.getS3Client();
        const result = await client.send(
          new GetObjectCommand({
            Bucket: env.STORAGE_BUCKET,
            Key: key,
          }),
        );
        if (!result.Body) {
          throw new NotFoundException('File not found');
        }
        return {
          stream: result.Body as Readable,
          contentType: result.ContentType || inferContentTypeFromKey(key),
          ...(typeof result.ContentLength === 'number'
            ? { contentLength: result.ContentLength }
            : {}),
        };
      } catch (err) {
        if (err instanceof NotFoundException) throw err;
        throw new NotFoundException('File not found');
      }
    }

    try {
      const localPath = this.resolveLocalPath(key);
      const fileStat = await stat(localPath);
      return {
        stream: createReadStream(localPath),
        contentType: inferContentTypeFromKey(key),
        contentLength: fileStat.size,
      };
    } catch {
      throw new NotFoundException('File not found');
    }
  }
}
