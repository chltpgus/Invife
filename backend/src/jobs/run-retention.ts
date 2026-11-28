import { loadConfig } from '../config';
import { createPool } from '../db';
import { createNotifier } from '../notify/notifier';
import { createStorage } from '../photos/storage';
import { dispatchBudgetAlerts } from './budget';
import { runRetention } from './retention';
import { LOCK_RETENTION, withAdvisoryLock } from './schedule';

// 매일 03:00 KST. `npm run job:retention -- --dry-run` 이면 지울 대상만 출력하고 아무것도 바꾸지 않는다.
const config = loadConfig();
const dryRun = process.argv.includes('--dry-run') || config.jobs.retentionDryRun;
const pool = createPool(config.databaseUrl);
const log = (line: string) => console.log(line);
try {
  const result = await withAdvisoryLock(pool, LOCK_RETENTION, () =>
    runRetention(pool, createStorage(config), {
      notifier: createNotifier(config.notify.hostEmailWebhook, log),
      dryRun,
    }),
  );
  if (!result) console.log(JSON.stringify({ skipped: 'locked' }));
  else console.log(JSON.stringify(result));
  if (!dryRun) {
    const budget = await dispatchBudgetAlerts(pool, createNotifier(config.notify.budgetAlertWebhook, log));
    console.log(JSON.stringify({ budgetAlerts: budget }));
  }
} finally {
  await pool.end();
}
