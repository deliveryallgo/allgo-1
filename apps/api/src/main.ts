import { createRequire } from 'node:module';
import { dirname } from 'node:path';
import { Logger } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { initAuthServer } from '@org/auth';
import { buildCorsConfig, getServerEnv } from '@org/env';
import express, { type NextFunction, type Request, type Response } from 'express';
import helmet from 'helmet';
import { AppModule } from './app/app.module.js';
import { GlobalExceptionFilter } from './common/http-exception.filter.js';
import { requestCorrelationMiddleware } from './common/request-context.middleware.js';
import { ResponseEnvelopeInterceptor } from './common/response.interceptor.js';
import { initSentryIfConfigured } from './common/sentry.js';

async function bootstrap() {
  const env = getServerEnv();
  const corsConfig = buildCorsConfig(env);
  await initSentryIfConfigured(env.SENTRY_DSN);

  const app = await NestFactory.create<NestExpressApplication>(AppModule, {
    bodyParser: false,
  });

  app.set('trust proxy', 1);

  app.use(requestCorrelationMiddleware);
  app.use(helmet());

  app.enableCors({
    origin: corsConfig.origins,
    credentials: corsConfig.credentials,
    methods: corsConfig.methods,
    allowedHeaders: corsConfig.allowedHeaders,
  });

  const [{ toNodeHandler }, authServer] = await Promise.all([
    import('better-auth/node'),
    initAuthServer(),
  ]);
  const authHandler = toNodeHandler(authServer);
  app.use((req: Request, res: Response, next: NextFunction) => {
    const normalizedPath = (req.path || req.url.split('?')[0] || '').replace(/\/+/g, '/');
    if (normalizedPath === '/api/auth/admin' || normalizedPath.startsWith('/api/auth/admin/')) {
      res.status(403).json({
        success: false,
        error: {
          code: 'FORBIDDEN',
          message: 'Better Auth admin endpoints are disabled. Use the Admin API instead.',
        },
      });
      return;
    }
    if (req.url.startsWith('/api/auth')) {
      Promise.resolve(authHandler(req, res)).catch((err: unknown) => {
        Logger.error('Auth handler failed', err instanceof Error ? err.stack : String(err));
        if (!res.headersSent) {
          res.status(500).json({
            success: false,
            error: {
              code: 'AUTH_SERVICE_ERROR',
              message: 'Authentication service is temporarily unavailable. Please try again.',
            },
          });
        }
      });
      return;
    }
    next();
  });

  app.use(
    express.json({
      limit: '1mb',
      verify: (req, _res, buf) => {
        if (req.url?.includes('/webhook')) {
          (req as Request & { rawBody?: Buffer }).rawBody = buf;
        }
      },
    }),
  );
  app.use(express.urlencoded({ extended: true, limit: '1mb' }));

  const globalPrefix = 'api';
  app.setGlobalPrefix(globalPrefix);
  app.useGlobalFilters(new GlobalExceptionFilter());
  app.useGlobalInterceptors(new ResponseEnvelopeInterceptor());

  if (env.SWAGGER_ENABLED) {
    const { DocumentBuilder, SwaggerModule } = await import('@nestjs/swagger');
    const swaggerConfig = new DocumentBuilder()
      .setTitle('AllGo API')
      .setDescription('Unified Commerce, Home Kitchen & Mobility Super-App API')
      .setVersion('1.0')
      .addBearerAuth()
      .addCookieAuth('allgo.session_token')
      .build();
    const document = SwaggerModule.createDocument(app, swaggerConfig);

    // Resolve swagger-ui-dist at runtime via Node require so static UI assets load reliably
    const runtimeRequire = createRequire(import.meta.url);
    const swaggerPkgDir = dirname(runtimeRequire.resolve('@nestjs/swagger/package.json'));
    const swaggerUiDistDir = dirname(
      runtimeRequire.resolve('swagger-ui-dist/package.json', { paths: [swaggerPkgDir] }),
    );
    const swaggerStatic = express.static(swaggerUiDistDir, { index: false });

    SwaggerModule.setup('docs', app, document, {
      useGlobalPrefix: false,
      jsonDocumentUrl: 'docs-json',
      swaggerOptions: { persistAuthorization: true },
    });

    app.use('/docs', swaggerStatic);
  }

  app.enableShutdownHooks();

  const server = await app.listen(env.PORT);
  server.keepAliveTimeout = 65_000;
  server.headersTimeout = 66_000;

  if (process.env['NX_READY_SIGNAL_SOCKET']) {
    try {
      const load = new Function('s', 'return import(s)') as (
        s: string,
      ) => Promise<{ emitReadySignal(server: unknown): boolean }>;
      (await load('@nx/js/ready-signal')).emitReadySignal(app.getHttpServer());
    } catch {
      // @nx/js isn't installed
    }
  }

  Logger.log(`AllGo API running on http://localhost:${env.PORT}/${globalPrefix}`);
  if (env.SWAGGER_ENABLED) {
    Logger.log(`Swagger Docs available at http://localhost:${env.PORT}/docs`);
  }
}

bootstrap().catch((err: unknown) => {
  const message = err instanceof Error ? err.message : String(err);
  console.error(`[API BOOT ERROR] ${message}`);
  process.exit(1);
});
