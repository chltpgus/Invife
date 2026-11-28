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
  created_at: Date | string;
};

/**
 * BUDGET_ALERT_WEBHOOK 으로 가는 본문. 평범한 JSON POST 이고 서명·인증 헤더는 없다(URL 자체가 비밀).
 * 금액 단위는 spend_cap_cents 와 같은 센트다. 통화 환산은 하지 않는다.
 */
export type BudgetAlertPayload = {
  kind: 'budget_alert';
  /** 집계 달(KST). YYYY-MM */
  month: string;
  /** 넘은 단계. 50, 80, 100 */
  thresholdPct: number;
  /** 실제 사용 비율(내림). 상한이 없으면 null */
  percentUsed: number | null;
  /** 이번 달 추정 비용(센트) */
  estimatedCents: number;
  /** 지출 상한(센트). 없으면 null */
  capCents: number | null;
  /** true 면 초안 생성·사진 업로드가 503 spend_cap 으로 막혀 있다 */
  blocked: boolean;
  /** 보낸 시각. ISO 8601 UTC */
  timestamp: string;
  /** 알림이 쌓인 시각. ISO 8601 UTC */
  alertCreatedAt: string;
  /** 사람이 읽는 한 줄 요약(Slack 등 text 필드를 쓰는 수신처용) */
  text: string;
};

export function budgetAlertPayload(row: AlertRow, now: Date, text: string): BudgetAlertPayload {
  const cap = row.cap_cents;
  return {
    kind: 'budget_alert',
    month: String(row.month).slice(0, 7),
    thresholdPct: row.threshold_pct,
    percentUsed: cap && cap > 0 ? Math.floor((row.estimated_cents * 100) / cap) : null,
    estimatedCents: row.estimated_cents,
    capCents: cap,
    blocked: cap !== null && row.estimated_cents >= cap,
    timestamp: now.toISOString(),
    alertCreatedAt: new Date(row.created_at).toISOString(),
    text,
  };
}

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
export async function dispatchBudgetAlerts(
  pool: Database,
  notifier: Notifier,
  limit = 20,
  now: Date = new Date(),
): Promise<DispatchStats> {
  const counts: DispatchStats = { sent: 0, skipped: 0, failed: 0 };
  const rows = await withService(pool, async (client) => {
    const result = await client.query<AlertRow>('select * from private.pull_budget_alerts($1)', [limit]);
    return result.rows;
  });
  for (const row of rows) {
    const message = budgetAlertMessage(row);
    const payload = budgetAlertPayload(row, now, `${message.subject}\n${message.body}`);
    const status: DeliveryStatus = await notifier.send({
      kind: 'budget_alert',
      channel: 'ops',
      to: null,
      ...message,
      payload,
    });
    counts[status] += 1;
    await withService(pool, (client) => client.query('select private.mark_budget_alert($1, $2)', [row.id, status]));
  }
  return counts;
}
