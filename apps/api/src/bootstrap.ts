import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import type { INestApplication } from '@nestjs/common';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import { AppModule } from './app.module.js';
import type { AppConfig } from './config.js';

export const API_PREFIX = 'api/v1';

/** Shared by main.ts and tests so both exercise the same HTTP setup. */
export async function configureApp(app: INestApplication, config: AppConfig): Promise<INestApplication> {
  app.setGlobalPrefix(API_PREFIX);
  app.enableShutdownHooks();
  const http = app.getHttpAdapter().getInstance() as { disable?: (setting: string) => void };
  http.disable?.('x-powered-by');
  if (config.apiDocs) {
    const document = SwaggerModule.createDocument(
      app,
      new DocumentBuilder().setTitle('Finoryt API').setDescription('Self-hosted PIT-38 crypto assistant').setVersion(config.version).build(),
    );
    SwaggerModule.setup('api/docs', app, document);
  }
  return app;
}

export async function createApp(config: AppConfig): Promise<INestApplication> {
  const app = await NestFactory.create(AppModule.forRoot(config));
  return configureApp(app, config);
}
