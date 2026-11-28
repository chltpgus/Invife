import { createHmac, randomUUID } from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';
import type { AuthenticatedRequest } from './auth.guard';

/**
 * 요청마다 JSON 한 줄. 남기는 것은 이것뿐이다.
 *   ts, level, msg, requestId, method, route(경로 템플릿), status, latencyMs, user(해시 또는 null)
 * 남기지 않는 것: 실제 경로·쿼리(슬러그·토큰이 들어간다), 헤더(Authorization), 본문(이름·전화번호·계좌·RSVP 토큰),
 * IP. 경로는 Express 가 맞춘 템플릿(`/v1/invitations/:slug`)만 쓰고, 맞는 라우트가 없으면 `(unmatched)` 다.
 */
export type RequestLogLine = {
  ts: string;
  level: 'info';
  msg: 'request';
  requestId: string;
  method: string;
  route: string;
  status: number;
  latencyMs: number;
  user: string | null;
};

const REQUEST_ID = /^[A-Za-z0-9._-]{8,64}$/;

export function requestId(header: string | string[] | undefined): string {
  const value = Array.isArray(header) ? header[0] : header;
  return value && REQUEST_ID.test(value) ? value : randomUUID();
}

/** 사용자 id 를 그대로 남기지 않는다. 비밀(INVIFE_LINK_SECRET)로 HMAC 한 앞 12자리. 같은 사용자끼리만 묶어 볼 수 있다. */
export function userHash(sub: string | undefined, secret: string): string | null {
  if (!sub) return null;
  return createHmac('sha256', secret || 'invife').update(sub).digest('hex').slice(0, 12);
}

export function routeTemplate(request: Request): string {
  const path = request.route?.path;
  return typeof path === 'string' ? path : '(unmatched)';
}

export function requestLogger(options: { secret: string; log: (line: string) => void; enabled: boolean }) {
  return (request: Request, response: Response, next: NextFunction): void => {
    const id = requestId(request.headers['x-request-id']);
    response.setHeader('X-Request-Id', id);
    if (!options.enabled) {
      next();
      return;
    }
    const started = process.hrtime.bigint();
    response.on('finish', () => {
      const line: RequestLogLine = {
        ts: new Date().toISOString(),
        level: 'info',
        msg: 'request',
        requestId: id,
        method: request.method,
        route: routeTemplate(request),
        status: response.statusCode,
        latencyMs: Math.round(Number(process.hrtime.bigint() - started) / 1e4) / 100,
        user: userHash((request as Partial<AuthenticatedRequest>).claims?.sub, options.secret),
      };
      options.log(JSON.stringify(line));
    });
    next();
  };
}
