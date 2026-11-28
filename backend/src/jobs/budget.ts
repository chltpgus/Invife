import type { Database } from '../db';
import { withService } from '../db';
import type { DeliveryStatus, Notifier } from '../notify/notifier';
import type { DispatchStats } from './retention';

type AlertRow = {
  id: string;
  month: string;
  threshold_pct: number;
  estimated_cents: number;
  cap_cents: number | null;
};

// spend_cap_cents 와 같은 단위(센트)로만 적는다. 통화 환산은 하지 않는다.
function cents(value: number | null): string {
  return value === null ? '상한 없음' : `${value}센트`;
}

export function budgetAlertMessage(row: AlertRow) {
  const month = String(row.month).slice(0, 7);
  const blocked = row.threshold_pct >= 100;
  return {
    subject: `[Invife] ${month} 예상 비용이 지출 상한의 ${row.threshold_pct}%에 닿았어요`,
    body: [
      `${month} 추정 비용 ${cents(row.estimated_cents)} / 상한 ${cents(row.cap_cents)} (${row.threshold_pct}%).`,
      blocked
        ? '상한에 닿아 초안 생성과 사진 업로드가 503 spend_cap 으로 막혔어요. RSVP 는 계속 받아요.'
        : '상한에 닿으면 초안 생성과 사진 업로드가 막혀요. RSVP 는 막지 않아요.',
      'Supabase Spend Cap 과 R2 사용량 알림은 콘솔에서 따로 확인해 주세요.',
    ].join('\n'),
    meta: {
      month,
      thresholdPct: row.threshold_pct,
      estimatedCents: row.estimated_cents,
      capCents: row.cap_cents,
    },
  };
}

/** 쌓인 예산 알림(50·80·100%)을 운영 채널로 보낸다. 같은 달·같은 단계는 한 번만 쌓인다. */
export async function dispatchBudgetAlerts(pool: Database, notifier: Notifier, limit = 20): Promise<DispatchStats> {
  const counts: DispatchStats = { sent: 0, skipped: 0, failed: 0 };
  const rows = await withService(pool, async (client) => {
    const result = await client.query<AlertRow>('select * from private.pull_budget_alerts($1)', [limit]);
    return result.rows;
  });
  for (const row of rows) {
    const message = budgetAlertMessage(row);
    const status: DeliveryStatus = await notifier.send({ kind: 'budget_alert', channel: 'ops', to: null, ...message });
    counts[status] += 1;
    await withService(pool, (client) => client.query('select private.mark_budget_alert($1, $2)', [row.id, status]));
  }
  return counts;
}
