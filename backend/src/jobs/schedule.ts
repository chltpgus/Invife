import type { Database } from '../db';

const KST_OFFSET_MS = 9 * 60 * 60 * 1000;

/** now 다음에 오는 KST hour:00 시각. 같은 시각이면 다음 날. */
export function nextDailyKst(now: Date, hourKst: number): Date {
  const kst = new Date(now.getTime() + KST_OFFSET_MS);
  const target = Date.UTC(kst.getUTCFullYear(), kst.getUTCMonth(), kst.getUTCDate(), hourKst, 0, 0, 0) - KST_OFFSET_MS;
  return new Date(target > now.getTime() ? target : target + 24 * 60 * 60 * 1000);
}

/**
 * 서버가 여러 대여도 한 대만 돌게 세션 advisory lock 을 잡는다.
 * 잡지 못하면 fn 을 부르지 않고 null.
 */
export async function withAdvisoryLock<T>(pool: Database, key: number, fn: () => Promise<T>): Promise<T | null> {
  const client = await pool.connect();
  try {
    const locked = await client.query<{ ok: boolean }>('select pg_try_advisory_lock($1) as ok', [key]);
    if (!locked.rows[0]?.ok) return null;
    try {
      return await fn();
    } finally {
      await client.query('select pg_advisory_unlock($1)', [key]);
    }
  } finally {
    client.release();
  }
}

export const LOCK_RETENTION = 0x1fe0_0001;
export const LOCK_BUDGET = 0x1fe0_0002;
