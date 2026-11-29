import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import { toNodeHandler } from 'better-auth/node';
import { AppModule } from './app.module.js';
import { AUTH } from './auth/auth.service.js';
import type { FinorytAuth } from './auth/auth.factory.js';
import type { AppConfig } from './config.js';

export const API_PREFIX = 'api/v1';
const AUTH_PATH = '/api/auth/';

/**
 * Shared by main.ts and tests. The app must be created with `bodyParser: false`: Better Auth reads the
 * raw request body itself, so its handler is mounted before Nest's JSON parser.
 */
export async function configureApp(app: NestExpressApplication, config: AppConfig): Promise<NestExpressApplication> {
  app.setGlobalPrefix(API_PREFIX);
  app.enableShutdownHooks();
  app.disable('x-powered-by');
  app.set('trust proxy', 'loopback'); // a reverse proxy on the same host may set X-Forwarded-For

  const authHandler = toNodeHandler(app.get<FinorytAuth>(AUTH));
  app.use((req: { url?: string }, res: unknown, next: () => void) => {
    if (req.url?.startsWith(AUTH_PATH)) return void authHandler(req as never, res as never);
    next();
  });
  app.useBodyParser('json', { limit: '1mb' });

  if (config.apiDocs) {
    const document = SwaggerModule.createDocument(
      app,
      new DocumentBuilder().setTitle('Finoryt API').setDescription('Self-hosted PIT-38 crypto assistant').setVersion(config.version).addCookieAuth('finoryt.session_token').build(),
    );
    SwaggerModule.setup('api/docs', app, document);
  }
  return app;
}

export async function createApp(config: AppConfig): Promise<NestExpressApplication> {
  const app = await NestFactory.create<NestExpressApplication>(AppModule.forRoot(config), { bodyParser: false });
  return configureApp(app, config);
}
