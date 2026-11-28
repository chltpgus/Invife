import type { Database } from '../db';
import { withService } from '../db';
import { LogNotifier, type Notifier } from '../notify/notifier';
import type { ObjectStorage } from '../photos/storage';

// 연락처·계좌 보존은 2026-11-28 제품 결정이다(TODO 아님). 퍼지 대상은 사진·받는 사람·RSVP 응답·회수 토큰뿐이다.
// private.app_settings.purge_include_host_contact / purge_include_accounts 는 켜지 않는다.
export type RetentionStats = {
  noticed: number;
  purgedInvitationIds: string[];
  hardDeletedInvitationIds: string[];
  expiredDraftInvitationIds: string[];
};

export type RetentionResult = RetentionStats & {
  dryRun: boolean;
  /** 퍼지로 내릴 정적 페이지 수. 드라이런이면 0 */
  rebuildsQueued: number;
  /** 지운 저장소 prefix 수. 드라이런이면 0 */
  storagePrefixesDeleted: number;
  outbox: DispatchStats;
};

export type DispatchStats = { sent: number; skipped: number; failed: number };

export type RetentionOptions = {
  /** 삭제 안내 발송자. 기본은 로그만(LogNotifier) */
  notifier?: Notifier;
  /** true 면 같은 SQL 을 트랜잭션 안에서 돌리고 롤백한다. 저장소 삭제·발송도 하지 않는다. */
  dryRun?: boolean;
  now?: Date;
};

const EMPTY: RetentionStats = {
  noticed: 0,
  purgedInvitationIds: [],
  hardDeletedInvitationIds: [],
  expiredDraftInvitationIds: [],
};

export async function runRetention(
  pool: Database,
  storage: ObjectStorage,
  options: RetentionOptions = {},
): Promise<RetentionResult> {
  const now = options.now ?? new Date();
  const notifier = options.notifier ?? new LogNotifier();

  if (options.dryRun) {
    const stats = await previewRetention(pool, now);
    return { ...stats, dryRun: true, rebuildsQueued: 0, storagePrefixesDeleted: 0, outbox: { sent: 0, skipped: 0, failed: 0 } };
  }

  const { stats, rebuildsQueued } = await withService(pool, async (client) => {
    const result = await client.query<{ stats: RetentionStats }>('select public.run_retention($1) as stats', [now.toISOString()]);
    const stats = result.rows[0]?.stats ?? EMPTY;
    const queued = await client.query<{ count: number }>('select private.enqueue_purge_rebuilds($1::uuid[]) as count', [
      stats.purgedInvitationIds,
    ]);
    return { stats, rebuildsQueued: Number(queued.rows[0]?.count ?? 0) };
  });

  const ids = new Set([
    ...stats.purgedInvitationIds,
    ...stats.hardDeletedInvitationIds,
    ...stats.expiredDraftInvitationIds,
  ]);
  for (const id of ids) await storage.deletePrefix(`inv/${id}`);
  const outbox = await dispatchOutbox(pool, notifier);
  return { ...stats, dryRun: false, rebuildsQueued, storagePrefixesDeleted: ids.size, outbox };
}

/** run_retention 을 실제로 돌린 뒤 롤백해서, 무엇이 지워질지만 돌려준다. */
async function previewRetention(pool: Database, now: Date): Promise<RetentionStats> {
  const client = await pool.connect();
  try {
    await client.query('begin');
    const result = await client.query<{ stats: RetentionStats }>('select public.run_retention($1) as stats', [now.toISOString()]);
    return result.rows[0]?.stats ?? EMPTY;
  } finally {
    try {
      await client.query('rollback');
    } catch {
      /* 끊긴 연결 */
    }
    client.release();
  }
}

export async function dispatchOutbox(pool: Database, notifier: Notifier, limit = 50): Promise<DispatchStats> {
  const counts: DispatchStats = { sent: 0, skipped: 0, failed: 0 };
  const rows = await withService(pool, async (client) => {
    const result = await client.query<{ id: string; invitation_id: string | null; to_address: string | null; body: string; channel: string }>(
      'select * from private.pull_notice_outbox($1)',
      [limit],
    );
    return result.rows;
  });
  for (const row of rows) {
    const status = row.to_address
      ? await notifier.send({
          kind: 'purge_soon',
          channel: row.channel,
          to: row.to_address,
          subject: '[Invife] 사진과 하객 정보 자동 삭제 안내',
          body: row.body,
          meta: { invitationId: row.invitation_id },
        })
      : 'skipped';
    counts[status] += 1;
    await withService(pool, (client) => client.query('select private.mark_notice_outbox($1, $2)', [row.id, status]));
  }
  return counts;
}
