import { NestFactory } from '@nestjs/core';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import cookieParser from 'cookie-parser';
import type { NextFunction, Request, Response } from 'express';
import helmet from 'helmet';
import { randomUUID } from 'node:crypto';
import { AppModule } from './app.module';
import { AppConfig } from './config/app-config.service';

async function bootstrap(): Promise<void> {
  const app = await NestFactory.create(AppModule, {
    rawBody: true,
    bodyParser: true,
    logger: process.env.NODE_ENV === 'production' ? ['error', 'warn', 'log'] : ['error', 'warn', 'log', 'debug'],
  });

  const config = app.get(AppConfig);

  app.getHttpAdapter().getInstance().set('trust proxy', 1);
  app.use(helmet({ contentSecurityPolicy: false, crossOriginResourcePolicy: { policy: 'same-site' } }));
  app.use(cookieParser());

  // Reject browser mutations from unknown origins before they reach a handler.
  app.use((request: Request, response: Response, next: NextFunction) => {
    const origin = request.headers.origin;
    const isMutation = !['GET', 'HEAD', 'OPTIONS'].includes(request.method);
    const isWebhook = request.path.includes('/payments/webhooks/');
    response.setHeader('Vary', 'Origin');
    if (origin && isMutation && !isWebhook && !config.corsOrigins.includes(origin)) {
      response.status(403).json({
        statusCode: 403,
        code: 'FORBIDDEN',
        message: 'Request origin is not allowed',
      });
      return;
    }
    next();
  });

  // Structured access logs with correlation IDs; never log bodies or query strings.
  app.use((request: Request & { requestId?: string; auth?: { user?: { id: string } } }, response: Response, next: NextFunction) => {
    const requestId = randomUUID();
    request.requestId = requestId;
    response.setHeader('X-Request-Id', requestId);
    const startedAt = process.hrtime.bigint();
    response.on('finish', () => {
      const durationMs = Number((process.hrtime.bigint() - startedAt) / 1_000_000n);
      const line = JSON.stringify({
        level: response.statusCode >= 500 ? 'error' : 'info',
        msg: 'http_request',
        requestId,
        method: request.method,
        path: request.path,
        status: response.statusCode,
        durationMs,
        userId: request.auth?.user?.id ?? null,
      });
      if (response.statusCode >= 500) console.error(line);
      else if (config.logLevel === 'debug') console.log(line);
    });
    next();
  });

  app.enableCors({
    origin: config.corsOrigins,
    credentials: true,
    methods: ['GET', 'POST', 'PATCH', 'PUT', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'Authorization', 'X-CSRF-Token', 'Idempotency-Key', 'X-Request-Id'],
    exposedHeaders: ['X-Request-Id'],
    maxAge: 600,
  });

  app.setGlobalPrefix('api/v1');
  app.enableShutdownHooks();

  const swaggerConfig = new DocumentBuilder()
    .setTitle('PerkX API')
    .setDescription(
      'Peer-to-peer coupon exchange API. Session cookies are HttpOnly; mutating cookie-authenticated requests require the x-csrf-token header. The sandbox payment provider is for local testing only and is refused in production.',
    )
    .setVersion('1.0')
    .addCookieAuth('perkx_session')
    .addBearerAuth()
    .addTag('Marketplace')
    .addTag('Authentication')
    .addTag('Admin')
    .build();
  const document = SwaggerModule.createDocument(app, swaggerConfig);
  SwaggerModule.setup('api/docs', app, document, {
    swaggerOptions: { persistAuthorization: true, tagsSorter: 'alpha' },
  });

  await app.listen(config.port, '0.0.0.0');
  console.log(
    JSON.stringify({
      level: 'info',
      msg: 'PerkX API listening',
      port: config.port,
      environment: config.nodeEnv,
      docs: `${config.apiUrl}/api/docs`,
    }),
  );
}

void bootstrap().catch((error: unknown) => {
  console.error(
    JSON.stringify({
      level: 'error',
      msg: 'API failed to start',
      error: error instanceof Error ? error.message : String(error),
    }),
  );
  process.exitCode = 1;
});
