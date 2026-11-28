import { Inject, Injectable, Module, type OnApplicationBootstrap, type OnApplicationShutdown } from '@nestjs/common';
import { createNotifier } from '../notify/notifier';
import { APP_DEPS, type AppDeps } from '../shared/runtime';
import { dispatchBudgetAlerts } from './budget';
import { runRetention } from './retention';
import { LOCK_BUDGET, LOCK_RETENTION, nextDailyKst, withAdvisoryLock } from './schedule';

/**
 * 장기 실행 서버 안에서 보관 작업과 예산 알림을 돈다. 기본은 꺼져 있다(JOBS_IN_PROCESS).
 * 호스팅이 정해지기 전이라 외부 cron(`npm run job:retention`)으로 돌려도 된다. 둘 다 켜도 advisory lock 으로 한 번만 돈다.
 */
@Injectable()
export class JobsService implements OnApplicationBootstrap, OnApplicationShutdown {
  private timers: NodeJS.Timeout[] = [];
  private stopped = false;

  constructor(@Inject(APP_DEPS) private readonly deps: AppDeps) {}

  onApplicationBootstrap(): void {
    const jobs = this.deps.config.jobs;
    if (!jobs.inProcess) return;
    this.scheduleRetention();
    const every = jobs.budgetIntervalMinutes * 60_000;
    this.timers.push(setInterval(() => void this.budgetOnce(), every));
  }

  onApplicationShutdown(): void {
    this.stopped = true;
    for (const timer of this.timers) clearTimeout(timer);
    this.timers = [];
  }

  private now(): Date {
    return this.deps.now?.() ?? new Date();
  }

  private scheduleRetention(): void {
    if (this.stopped) return;
    const now = this.now();
    const delay = nextDailyKst(now, this.deps.config.jobs.retentionHourKst).getTime() - now.getTime();
    const timer = setTimeout(async () => {
      await this.retentionOnce();
      this.scheduleRetention();
    }, delay);
    this.timers.push(timer);
  }

  async retentionOnce() {
    const { pool, storage, config } = this.deps;
    try {
      const result = await withAdvisoryLock(pool, LOCK_RETENTION, () =>
        runRetention(pool, storage, {
          notifier: createNotifier(config.notify.hostEmailWebhook, (line) => console.log(line)),
          dryRun: config.jobs.retentionDryRun,
          now: this.now(),
        }),
      );
      if (result) console.log(`[jobs] retention ${JSON.stringify(summary(result))}`);
      return result;
    } catch (error) {
      console.error('[jobs] retention failed', error instanceof Error ? error.message : error);
      return null;
    }
  }

  async budgetOnce() {
    const { pool, config } = this.deps;
    try {
      return await withAdvisoryLock(pool, LOCK_BUDGET, () =>
        dispatchBudgetAlerts(pool, createNotifier(config.notify.budgetAlertWebhook, (line) => console.log(line)), 20, this.now()),
      );
    } catch (error) {
      console.error('[jobs] budget alerts failed', error instanceof Error ? error.message : error);
      return null;
    }
  }
}

function summary(result: Awaited<ReturnType<typeof runRetention>>) {
  return {
    dryRun: result.dryRun,
    noticed: result.noticed,
    purged: result.purgedInvitationIds.length,
    hardDeleted: result.hardDeletedInvitationIds.length,
    expiredDrafts: result.expiredDraftInvitationIds.length,
    rebuildsQueued: result.rebuildsQueued,
    outbox: result.outbox,
  };
}

@Module({ providers: [JobsService], exports: [JobsService] })
export class JobsModule {}
