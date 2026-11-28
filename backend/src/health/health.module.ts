import { Controller, Get, Inject, Module, Res } from '@nestjs/common';
import type { Response } from 'express';
import { PublicRoute } from '../shared/auth.guard';
import { APP_DEPS, type AppDeps } from '../shared/runtime';

/**
 * - GET /health: 살아 있음(liveness). DB 를 보지 않고 항상 200.
 * - GET /health/ready: 준비됨(readiness). DB 에 `select 1` 이 2초 안에 되면 200, 아니면 503.
 * 인증 없음. 비밀·버전 같은 내부 정보는 주지 않는다.
 */
@PublicRoute()
@Controller('health')
class HealthController {
  constructor(@Inject(APP_DEPS) private readonly deps: AppDeps) {}

  @Get()
  live() {
    return { status: 'ok' };
  }

  @Get('ready')
  async ready(@Res({ passthrough: true }) response: Response) {
    const ok = await pingDatabase(this.deps, 2_000);
    response.setHeader('Cache-Control', 'no-store');
    if (!ok) {
      response.status(503);
      return { status: 'unavailable', checks: { database: 'fail' } };
    }
    return { status: 'ok', checks: { database: 'ok' } };
  }
}

async function pingDatabase(deps: AppDeps, timeoutMs: number): Promise<boolean> {
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<false>((resolve) => {
    timer = setTimeout(() => resolve(false), timeoutMs);
  });
  const ping = deps.pool
    .query('select 1')
    .then(() => true)
    .catch(() => false);
  try {
    return await Promise.race([ping, timeout]);
  } finally {
    clearTimeout(timer);
  }
}

@Module({ controllers: [HealthController] })
export class HealthModule {}
