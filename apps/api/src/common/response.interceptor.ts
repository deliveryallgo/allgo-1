import {
  CallHandler,
  ExecutionContext,
  Injectable,
  NestInterceptor,
  SetMetadata,
} from '@nestjs/common';
import { SSE_METADATA } from '@nestjs/common/constants';
import { map, type Observable } from 'rxjs';

export const SKIP_RESPONSE_ENVELOPE_KEY = 'allgo:skipResponseEnvelope';

export function SkipResponseEnvelope(): MethodDecorator & ClassDecorator {
  return SetMetadata(SKIP_RESPONSE_ENVELOPE_KEY, true);
}

@Injectable()
export class ResponseEnvelopeInterceptor<T> implements NestInterceptor<
  T,
  { success: true; data: T } | T
> {
  intercept(
    context: ExecutionContext,
    next: CallHandler<T>,
  ): Observable<{ success: true; data: T } | T> {
    if (
      Reflect.getMetadata(SSE_METADATA, context.getHandler()) ||
      Reflect.getMetadata(SKIP_RESPONSE_ENVELOPE_KEY, context.getHandler()) ||
      Reflect.getMetadata(SKIP_RESPONSE_ENVELOPE_KEY, context.getClass())
    ) {
      return next.handle();
    }
    return next.handle().pipe(
      map((data) => ({
        success: true as const,
        data,
      })),
    );
  }
}
