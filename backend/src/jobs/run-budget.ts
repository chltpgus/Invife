import { loadConfig } from '../config';
import { createPool } from '../db';
import { createNotifier } from '../notify/notifier';
import { dispatchBudgetAlerts } from './budget';
import { LOCK_BUDGET, withAdvisoryLock } from './schedule';

// 예산 알림만 보낸다. 외부 cron 으로 15분마다 돌린다.
const config = loadConfig();
const pool = createPool(config.databaseUrl);
try {
  const result = await withAdvisoryLock(pool, LOCK_BUDGET, () =>
    dispatchBudgetAlerts(pool, createNotifier(config.notify.budgetAlertWebhook, (line) => console.log(line))),
  );
  console.log(JSON.stringify(result ?? { skipped: 'locked' }));
} finally {
  await pool.end();
}
