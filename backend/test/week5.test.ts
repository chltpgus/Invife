import { randomUUID } from 'node:crypto';
import { afterAll, beforeEach, describe, expect, test } from 'vitest';
import { createApp } from '../src/app';
import { loadConfig } from '../src/config';
import { dispatchBudgetAlerts } from '../src/jobs/budget';
import { JobsService } from '../src/jobs/jobs.module';
import { runRetention } from '../src/jobs/retention';
import { nextDailyKst, withAdvisoryLock } from '../src/jobs/schedule';
import { LogNotifier, WebhookNotifier, maskAddress, type NoticeMessage, type Notifier } from '../src/notify/notifier';
import { createStorage } from '../src/photos/storage';
import { accessToken, adminPool, appPool, insertUser, nestClient, readJson, resetDatabase, testConfig } from './helpers';

const admin = adminPool();
const pool = appPool();
const config = testConfig({ limits: { recipientWritesPerHour: 2 } as never });
const storage = createStorage(config);
const nestApp = await createApp({ pool, config, storage, now: () => new Date('2026-11-17T03:00:00.000Z') });
const app = nestClient(nestApp);

beforeEach(() => resetDatabase(admin));
afterAll(async () => {
  await nestApp.close();
  await admin.end();
  await pool.end();
});

class RecordingNotifier implements Notifier {
  readonly name = 'recording';
  readonly sent: NoticeMessage[] = [];
  constructor(private readonly status: 'sent' | 'failed' = 'sent') {}
  async send(message: NoticeMessage) {
    this.sent.push(message);
    return this.status;
  }
}

function auth(token: string): Record<string, string> {
  return { authorization: `Bearer ${token}`, 'content-type': 'application/json' };
}

async function seedEndedInvitation(email: string | null = 'host@example.com') {
  const owner = randomUUID();
  const invitation = randomUUID();
  await insertUser(admin, owner, false, email);
  await admin.query(
    `insert into invitations (id, owner_id, slug, status, ceremony_date)
     values ($1, $2, 'endedinvite', 'published', '2020-01-01')`,
    [invitation, owner],
  );
  await admin.query(
    `insert into invitation_photos (invitation_id, sort, status, width, height) values ($1, 0, 'ready', 800, 800)`,
    [invitation],
  );
  return { owner, invitation };
}

describe('보관 작업', () => {
  test('드라이런은 지울 대상만 알려 주고 DB·저장소·발송은 건드리지 않는다', async () => {
    const { invitation } = await seedEndedInvitation();
    const notifier = new RecordingNotifier();
    const preview = await runRetention(pool, storage, { dryRun: true, notifier, now: new Date('2026-11-17T03:00:00.000Z') });
    expect(preview.dryRun).toBe(true);
    expect(preview.purgedInvitationIds).toEqual([invitation]);
    expect(preview.noticed).toBe(1);
    expect(preview.rebuildsQueued).toBe(0);
    expect(notifier.sent).toHaveLength(0);
    const row = await admin.query<{ purged_at: Date | null; purge_notice_sent_at: Date | null }>(
      'select purged_at, purge_notice_sent_at from invitations where id = $1',
      [invitation],
    );
    expect(row.rows[0]).toEqual({ purged_at: null, purge_notice_sent_at: null });
    expect((await admin.query('select 1 from invitation_photos where invitation_id = $1', [invitation])).rowCount).toBe(1);
    expect((await admin.query('select 1 from host_notices')).rowCount).toBe(0);
    expect((await admin.query('select 1 from private.notice_outbox')).rowCount).toBe(0);
  });

  test('삭제 안내는 Notifier 로 보내고, 퍼지된 발행 초대장은 정적 페이지 내리기를 한 번만 큐에 넣는다', async () => {
    const { invitation, owner } = await seedEndedInvitation();
    const notifier = new RecordingNotifier();
    const first = await runRetention(pool, storage, { notifier, now: new Date('2026-11-17T03:00:00.000Z') });
    expect(first.purgedInvitationIds).toEqual([invitation]);
    expect(first.rebuildsQueued).toBe(1);
    expect(first.outbox).toEqual({ sent: 1, skipped: 0, failed: 0 });
    expect(notifier.sent[0]).toMatchObject({ kind: 'purge_soon', channel: 'kakao_email', to: 'host@example.com' });
    expect(notifier.sent[0]?.meta).toEqual({ invitationId: invitation });

    const outbox = await admin.query<{ status: string }>('select status from private.notice_outbox');
    expect(outbox.rows.map((row) => row.status)).toEqual(['sent']);
    const rebuilds = await admin.query<{ action: string; page_path: string; owner_id: string }>(
      'select action, page_path, owner_id from static_rebuilds',
    );
    expect(rebuilds.rows).toEqual([{ action: 'unpublish', page_path: '/i/endedinvite/', owner_id: owner }]);
    expect((await readJson(await app.request('/v1/invitations/endedinvite'))).status).toBe(404);

    const again = await runRetention(pool, storage, { notifier, now: new Date('2026-11-18T03:00:00.000Z') });
    expect(again.rebuildsQueued).toBe(0);
    expect(notifier.sent).toHaveLength(1);
  });

  test('이메일이 없으면 보내지 않고 skipped, 발송 실패는 failed 로 남는다', async () => {
    await seedEndedInvitation(null);
    const notifier = new RecordingNotifier('failed');
    const noEmail = await runRetention(pool, storage, { notifier, now: new Date('2026-11-17T03:00:00.000Z') });
    expect(noEmail.outbox).toEqual({ sent: 0, skipped: 0, failed: 0 });
    expect((await admin.query<{ status: string }>('select status from private.notice_outbox')).rows[0]?.status).toBe('skipped');

    await resetDatabase(admin);
    await seedEndedInvitation('host@example.com');
    const failed = await runRetention(pool, storage, { notifier, now: new Date('2026-11-17T03:00:00.000Z') });
    expect(failed.outbox).toEqual({ sent: 0, skipped: 0, failed: 1 });
    expect((await admin.query<{ status: string }>('select status from private.notice_outbox')).rows[0]?.status).toBe('failed');
  });
});

describe('예산 알림', () => {
  test('50·80·100% 는 한 번씩만 쌓이고 한 번만 보낸다', async () => {
    await admin.query('update private.app_settings set spend_cap_cents = 100, estimate_cents_per_draft = 30 where id = 1');
    for (let i = 0; i < 4; i += 1) await admin.query('select private.add_usage(1, 0, 0)');
    const notifier = new RecordingNotifier();
    const first = await dispatchBudgetAlerts(pool, notifier);
    expect(first).toEqual({ sent: 3, skipped: 0, failed: 0 });
    expect(notifier.sent.map((message) => message.meta?.thresholdPct)).toEqual([50, 80, 100]);
    expect(notifier.sent[2]?.subject).toContain('100%');
    expect(notifier.sent[2]?.body).toContain('spend_cap');
    expect(notifier.sent.every((message) => message.kind === 'budget_alert' && message.to === null)).toBe(true);

    await admin.query('select private.add_usage(1, 0, 0)');
    const second = await dispatchBudgetAlerts(pool, notifier);
    expect(second).toEqual({ sent: 0, skipped: 0, failed: 0 });
    const rows = await admin.query<{ status: string; notified_at: Date | null }>('select status, notified_at from private.budget_alerts');
    expect(rows.rows.every((row) => row.status === 'sent' && row.notified_at)).toBe(true);
  });

  test('서버 안 작업(JobsService)도 같은 함수를 lock 안에서 부른다', async () => {
    await admin.query('update private.app_settings set spend_cap_cents = 10, estimate_cents_per_draft = 10 where id = 1');
    await admin.query('select private.add_usage(1, 0, 0)');
    const jobs = nestApp.get(JobsService);
    expect(await jobs.budgetOnce()).toEqual({ sent: 0, skipped: 3, failed: 0 });
    const retention = await jobs.retentionOnce();
    expect(retention).toMatchObject({ dryRun: false, noticed: 0, rebuildsQueued: 0 });
  });

  test('웹훅 본문에는 금액·상한·비율·ISO 시각이 평범한 JSON 으로 실린다', async () => {
    await admin.query('update private.app_settings set spend_cap_cents = 100, estimate_cents_per_draft = 41 where id = 1');
    await admin.query('select private.add_usage(1, 0, 0)');
    await admin.query('select private.add_usage(1, 0, 0)');
    const calls: Array<{ url: string; contentType: string | null; body: Record<string, unknown> }> = [];
    const notifier = new WebhookNotifier('https://hooks.example/ops', (async (url: string, init: RequestInit) => {
      calls.push({ url, contentType: new Headers(init.headers).get('content-type'), body: JSON.parse(String(init.body)) });
      return new Response(null, { status: 200 });
    }) as typeof fetch);
    const sentAt = new Date('2026-11-28T10:00:00.000Z');
    expect(await dispatchBudgetAlerts(pool, notifier, 20, sentAt)).toEqual({ sent: 2, skipped: 0, failed: 0 });
    expect(calls.map((call) => call.url)).toEqual(['https://hooks.example/ops', 'https://hooks.example/ops']);
    expect(calls[0]?.contentType).toBe('application/json');
    const high = calls[1]?.body as Record<string, unknown>;
    expect(high).toMatchObject({
      kind: 'budget_alert',
      thresholdPct: 80,
      percentUsed: 82,
      estimatedCents: 82,
      capCents: 100,
      blocked: false,
      timestamp: '2026-11-28T10:00:00.000Z',
    });
    expect(high.month).toMatch(/^\d{4}-\d{2}$/);
    expect(new Date(String(high.alertCreatedAt)).toISOString()).toBe(high.alertCreatedAt);
    expect(String(high.text)).toContain('80%');
    expect(calls[0]?.body).toMatchObject({ thresholdPct: 50, percentUsed: 82 });
    expect(Object.keys(high).sort()).toEqual(
      ['alertCreatedAt', 'blocked', 'capCents', 'estimatedCents', 'kind', 'month', 'percentUsed', 'text', 'thresholdPct', 'timestamp'],
    );
  });

  test('웹훅이 없으면 로그만 남기고 skipped', async () => {
    await admin.query('update private.app_settings set spend_cap_cents = 10, estimate_cents_per_draft = 10 where id = 1');
    await admin.query('select private.add_usage(1, 0, 0)');
    const lines: string[] = [];
    const result = await dispatchBudgetAlerts(pool, new LogNotifier((line) => lines.push(line)));
    expect(result).toEqual({ sent: 0, skipped: 3, failed: 0 });
    expect(lines).toHaveLength(3);
  });

  test('GET /v1/editor/admin/usage 는 어드민만 이번 달 카운터와 알림을 본다', async () => {
    const adminId = randomUUID();
    const host = randomUUID();
    await insertUser(admin, adminId, false);
    await insertUser(admin, host, false);
    await admin.query('update private.app_settings set spend_cap_cents = 100, estimate_cents_per_draft = 60 where id = 1');
    await admin.query('select private.add_usage(1, 2048, 3)');

    const denied = await readJson(await app.request('/v1/editor/admin/usage', { headers: auth(await accessToken(host)) }));
    expect(denied.status).toBe(403);
    expect(denied.body).toEqual({ error: { code: 'forbidden', reason: 'admin_required' } });

    const allowed = await readJson(await app.request('/v1/editor/admin/usage', { headers: auth(await accessToken(adminId, { admin: true })) }));
    expect(allowed.status).toBe(200);
    expect(allowed.body.usage).toMatchObject({
      drafts: 1,
      photoBytes: 2048,
      rsvpSubmits: 3,
      estimatedCents: 60,
      capCents: 100,
      blocked: false,
    });
    const usage = allowed.body.usage as { month: string; alerts: Array<{ thresholdPct: number; status: string }> };
    expect(usage.month).toMatch(/^\d{4}-\d{2}$/);
    expect(usage.alerts.map((alert) => [alert.thresholdPct, alert.status])).toEqual([[50, 'pending']]);
  });
});

describe('남용 방지', () => {
  test('받는 사람 추가·링크 다시 만들기는 사용자당 시간 한도가 있다', async () => {
    const host = randomUUID();
    const invitation = randomUUID();
    await insertUser(admin, host, false);
    await admin.query(`insert into invitations (id, owner_id, slug, status) values ($1, $2, 'limitinvite', 'draft')`, [invitation, host]);
    const token = await accessToken(host);
    const add = (name: string) =>
      app.request(`/v1/editor/invitations/${invitation}/recipients`, {
        method: 'POST',
        headers: auth(token),
        body: JSON.stringify({ names: [name] }),
      });
    expect((await add('김하객')).status).toBe(201);
    const second = await readJson(await add('이하객'));
    const recipientId = (second.body.recipients as Array<{ id: string }>)[0]?.id;
    expect(second.status).toBe(201);
    const limited = await readJson(
      await app.request(`/v1/editor/invitations/${invitation}/recipients/${recipientId}/reissue`, { method: 'POST', headers: auth(token) }),
    );
    expect(limited.status).toBe(429);
    expect(limited.body).toMatchObject({ error: { code: 'rate_limited' } });
    expect(Number(limited.retryAfter)).toBeGreaterThan(0);
  });

  test('API 응답은 스크립트를 실행할 수 없는 보안 헤더를 붙인다', async () => {
    const response = await app.request('/v1/invitations');
    expect(response.headers.get('content-security-policy')).toBe("default-src 'none'; frame-ancestors 'none'; base-uri 'none'");
    expect(response.headers.get('x-content-type-options')).toBe('nosniff');
    expect(response.headers.get('referrer-policy')).toBe('no-referrer');
  });

  test('광고 스위치 기본값은 꺼져 있다', async () => {
    const host = randomUUID();
    await insertUser(admin, host, false);
    const session = await readJson(await app.request('/v1/editor/session', { headers: auth(await accessToken(host)) }));
    expect(session.body).toMatchObject({ adsEnabled: false, showAds: false });
  });
});

describe('제품 결정 고정', () => {
  test('연락처·계좌 퍼지는 꺼져 있고(2026-11-28 결정) 30일 뒤에도 전화번호와 계좌가 남는다', async () => {
    const flags = await admin.query<{ c: boolean; a: boolean }>(
      'select purge_include_host_contact as c, purge_include_accounts as a from private.app_settings where id = 1',
    );
    expect(flags.rows[0]).toEqual({ c: false, a: false });
    const { invitation } = await seedEndedInvitation();
    await admin.query(`update invitations set groom_phone = '010-1111-2222' where id = $1`, [invitation]);
    await admin.query(
      `insert into invitation_accounts (invitation_id, side, sort, holder, bank, account_number) values ($1, 'groom', 0, '김신랑', '국민', '12345678')`,
      [invitation],
    );
    await runRetention(pool, storage, { now: new Date('2026-11-17T03:00:00.000Z') });
    const row = await admin.query<{ groom_phone: string }>('select groom_phone from invitations where id = $1', [invitation]);
    expect(row.rows[0]?.groom_phone).toBe('010-1111-2222');
    expect((await admin.query('select 1 from invitation_accounts where invitation_id = $1', [invitation])).rowCount).toBe(1);
  });

  test('비회원 초안 생성은 TURNSTILE_SECRET_KEY 가 있어도 Turnstile 토큰을 요구하지 않는다(Supabase Auth 가 가입 때 검사)', async () => {
    const withKey = testConfig({ turnstileSecret: 'secret' });
    const calls: string[] = [];
    const keyed = await createApp({
      pool,
      config: withKey,
      storage,
      now: () => new Date('2026-11-17T03:00:00.000Z'),
      verifyTurnstile: async (token) => {
        calls.push(token);
        return 'failed';
      },
    });
    try {
      const anon = randomUUID();
      await insertUser(admin, anon, true);
      const created = await readJson(
        await nestClient(keyed).request('/v1/editor/invitations', {
          method: 'POST',
          headers: auth(await accessToken(anon, { anonymous: true })),
          body: '{}',
        }),
      );
      expect(created.status).toBe(201);
      expect(calls).toEqual([]);
    } finally {
      await keyed.close();
    }
  });
});

describe('스케줄·설정', () => {
  test('다음 실행 시각은 KST 03:00', () => {
    expect(nextDailyKst(new Date('2026-11-28T10:00:00.000Z'), 3).toISOString()).toBe('2026-11-28T18:00:00.000Z');
    expect(nextDailyKst(new Date('2026-11-28T17:59:59.000Z'), 3).toISOString()).toBe('2026-11-28T18:00:00.000Z');
    expect(nextDailyKst(new Date('2026-11-28T18:00:00.000Z'), 3).toISOString()).toBe('2026-11-29T18:00:00.000Z');
    expect(nextDailyKst(new Date('2026-11-28T15:30:00.000Z'), 0).toISOString()).toBe('2026-11-29T15:00:00.000Z');
  });

  test('advisory lock 은 한 번에 하나만 돈다', async () => {
    let release!: () => void;
    const holding = withAdvisoryLock(pool, 4242, () => new Promise<string>((resolve) => { release = () => resolve('first'); }));
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(await withAdvisoryLock(pool, 4242, async () => 'second')).toBeNull();
    release();
    expect(await holding).toBe('first');
    expect(await withAdvisoryLock(pool, 4242, async () => 'third')).toBe('third');
  });

  test('작업·알림 환경 변수는 안전한 기본값을 가진다', () => {
    const defaults = loadConfig({});
    expect(defaults.jobs).toEqual({ inProcess: false, retentionHourKst: 3, retentionDryRun: false, budgetIntervalMinutes: 15 });
    expect(defaults.notify).toEqual({ hostEmailWebhook: '', budgetAlertWebhook: '' });
    expect(defaults.limits.recipientWritesPerHour).toBe(60);
    const set = loadConfig({
      JOBS_IN_PROCESS: 'true',
      RETENTION_HOUR_KST: '4',
      RETENTION_DRY_RUN: '1',
      KAKAO_EMAIL_WEBHOOK: 'https://hooks.example/mail',
      BUDGET_ALERT_WEBHOOK: 'https://hooks.example/ops',
    });
    expect(set.jobs).toMatchObject({ inProcess: true, retentionHourKst: 4, retentionDryRun: true });
    expect(set.notify).toEqual({ hostEmailWebhook: 'https://hooks.example/mail', budgetAlertWebhook: 'https://hooks.example/ops' });
    expect(loadConfig({ RETENTION_HOUR_KST: '25' }).jobs.retentionHourKst).toBe(3);
  });

  test('웹훅 Notifier 는 JSON 을 POST 하고 실패를 failed 로 돌려준다', async () => {
    const calls: Array<{ url: string; body: unknown }> = [];
    const ok = new WebhookNotifier('https://hooks.example/x', (async (url: string, init: RequestInit) => {
      calls.push({ url, body: JSON.parse(String(init.body)) });
      return new Response(null, { status: 204 });
    }) as typeof fetch);
    const message: NoticeMessage = { kind: 'budget_alert', channel: 'ops', to: null, subject: 's', body: 'b' };
    expect(await ok.send(message)).toBe('sent');
    expect(calls[0]).toEqual({ url: 'https://hooks.example/x', body: { kind: 'budget_alert', channel: 'ops', to: null, subject: 's', body: 'b', meta: {} } });
    const bad = new WebhookNotifier('https://hooks.example/x', (async () => new Response(null, { status: 500 })) as typeof fetch);
    expect(await bad.send(message)).toBe('failed');
    const down = new WebhookNotifier('https://hooks.example/x', (async () => { throw new Error('down'); }) as typeof fetch);
    expect(await down.send(message)).toBe('failed');
    expect(maskAddress('host@example.com')).toBe('ho***@example.com');
  });
});
