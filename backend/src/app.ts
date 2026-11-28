import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { raw } from 'express';
import type { INestApplication } from '@nestjs/common';
import { AppModule } from './app.module';
import { requestLogger } from './shared/request-log';
import type { AppDeps } from './shared/runtime';

export type { AppDeps } from './shared/runtime';

export async function createApp(deps: AppDeps): Promise<INestApplication> {
  const app = await NestFactory.create(AppModule.register(deps), { logger: false });
  const express = app.getHttpAdapter().getInstance();
  express.disable('x-powered-by');
  express.disable('etag');
  // 요청 id(X-Request-Id 를 받거나 만든다)와 JSON 한 줄 요청 로그. 경로 템플릿·상태·지연만 남긴다(request-log.ts).
  app.use(
    requestLogger({
      secret: deps.config.linkSecret,
      enabled: deps.config.requestLog,
      log: deps.log ?? ((line) => process.stdout.write(`${line}\n`)),
    }),
  );
  // JSON API 라 문서로 그려질 일이 없다. 광고·외부 스크립트가 이 출처에서 실행되지 않게 막는다.
  // 하객 페이지 /i/* 의 CSP 는 정적 호스트 헤더가 맡는다(하객 계약 7절).
  app.use((_request: unknown, response: { setHeader(name: string, value: string): void }, next: () => void) => {
    response.setHeader('X-Content-Type-Options', 'nosniff');
    response.setHeader('Referrer-Policy', 'no-referrer');
    response.setHeader('Content-Security-Policy', "default-src 'none'; frame-ancestors 'none'; base-uri 'none'");
    next();
  });
  app.use(raw({ type: ['image/*', 'application/octet-stream'], limit: '21mb' }));
  app.enableCors({
    origin(origin: string | undefined, callback: (error: Error | null, allow?: boolean | string) => void) {
      const allowed = !origin || deps.config.corsOrigins.includes(origin);
      callback(null, allowed ? origin ?? true : deps.config.corsOrigins[0] ?? false);
    },
    allowedHeaders: ['Authorization', 'Content-Type', 'If-Match', 'X-Request-Id'],
    methods: ['GET', 'POST', 'PATCH', 'PUT', 'DELETE', 'OPTIONS'],
    exposedHeaders: ['Retry-After', 'X-Request-Id'],
  });
  app.enableShutdownHooks();
  await app.init();
  return app;
}
