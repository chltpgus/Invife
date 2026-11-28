export type Config = {
  port: number;
  databaseUrl: string;
  jwtSecret: string;
  linkSecret: string;
  publicBaseUrl: string;
  corsOrigins: string[];
  dataDir: string;
  turnstileSecret: string;
  turnstileHostname: string;
  notify: {
    /** 삭제 안내(카카오 계정 이메일 등) 발송 웹훅. 비우면 로그만 남기고 outbox 는 skipped */
    hostEmailWebhook: string;
    /** 운영 예산 알림 웹훅(평범한 JSON POST, 본문은 jobs/budget.ts 의 BudgetAlertPayload). 비우면 로그만. URL 은 배포 때 받는다. */
    budgetAlertWebhook: string;
  };
  /**
   * 호스트 연락처(전화번호)와 계좌번호는 행사 30일 뒤에도 자동으로 지우지 않는다.
   * 2026-11-28 제품 결정이다. TODO 가 아니다. 서버 설정에는 이 스위치가 없고
   * DB 의 private.app_settings.purge_include_host_contact / purge_include_accounts 는 항상 false 여야 한다.
   * 30일 뒤에 지우는 것은 사진·받는 사람 명단·RSVP 응답·회수된 토큰뿐이다.
   */
  jobs: {
    /** true 면 이 서버 프로세스가 보관 작업·예산 알림을 직접 돈다 */
    inProcess: boolean;
    /** 보관 작업 시각(KST 시). 기본 3 */
    retentionHourKst: number;
    /** true 면 보관 작업을 롤백 모드로만 돈다(아무것도 지우지 않음) */
    retentionDryRun: boolean;
    budgetIntervalMinutes: number;
  };
  /** 비우면 GET /v1/rebuilds 는 404. 브라우저에 넣지 않는다. */
  rebuildToken: string;
  r2: {
    accountId: string;
    accessKeyId: string;
    secretAccessKey: string;
    bucket: string;
  } | null;
  limits: {
    contextPerMinute: number;
    publicPer10Min: number;
    publicPerHour: number;
    personalPerHour: number;
    draftsPerHour: number;
    draftsPerIpHour: number;
    presignPerHour: number;
    claimsPerHour: number;
    recipientWritesPerHour: number;
  };
};

function flag(value: string | undefined): boolean {
  return ['1', 'true', 'yes', 'on'].includes((value ?? '').trim().toLowerCase());
}

function hour(value: string | undefined, fallback: number): number {
  if (value === undefined || value.trim() === '') return fallback;
  const parsed = Number(value);
  return Number.isInteger(parsed) && parsed >= 0 && parsed <= 23 ? parsed : fallback;
}

function num(value: string | undefined, fallback: number): number {
  if (!value) return fallback;
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

function trimSlash(value: string): string {
  return value.replace(/\/$/, '');
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const accountId = env.R2_ACCOUNT_ID ?? '';
  const accessKeyId = env.R2_ACCESS_KEY_ID ?? '';
  const secretAccessKey = env.R2_SECRET_ACCESS_KEY ?? '';
  const bucket = env.R2_BUCKET ?? '';
  const r2Ready = Boolean(accountId && accessKeyId && secretAccessKey && bucket);
  return {
    port: num(env.PORT, 8787),
    databaseUrl: env.DATABASE_URL ?? '',
    jwtSecret: env.SUPABASE_JWT_SECRET ?? '',
    linkSecret: env.INVIFE_LINK_SECRET ?? '',
    publicBaseUrl: trimSlash(env.INVIFE_PUBLIC_BASE_URL || 'http://localhost:8787'),
    corsOrigins: (env.CORS_ORIGINS || 'http://localhost:3000')
      .split(',')
      .map((item) => item.trim())
      .filter(Boolean),
    dataDir: env.DATA_DIR || '.data',
    turnstileSecret: env.TURNSTILE_SECRET_KEY ?? '',
    turnstileHostname: env.TURNSTILE_HOSTNAME ?? '',
    notify: {
      hostEmailWebhook: env.KAKAO_EMAIL_WEBHOOK ?? '',
      budgetAlertWebhook: env.BUDGET_ALERT_WEBHOOK ?? '',
    },
    jobs: {
      inProcess: flag(env.JOBS_IN_PROCESS),
      retentionHourKst: hour(env.RETENTION_HOUR_KST, 3),
      retentionDryRun: flag(env.RETENTION_DRY_RUN),
      budgetIntervalMinutes: num(env.BUDGET_ALERT_INTERVAL_MINUTES, 15),
    },
    rebuildToken: env.STATIC_REBUILD_TOKEN ?? '',
    r2: r2Ready ? { accountId, accessKeyId, secretAccessKey, bucket } : null,
    limits: {
      contextPerMinute: num(env.RATE_LIMIT_CONTEXT_PER_MINUTE, 60),
      publicPer10Min: num(env.RATE_LIMIT_PUBLIC_PER_10_MIN, 10),
      publicPerHour: num(env.RATE_LIMIT_PUBLIC_PER_HOUR, 300),
      personalPerHour: num(env.RATE_LIMIT_PERSONAL_PER_HOUR, 20),
      draftsPerHour: num(env.RATE_LIMIT_DRAFTS_PER_HOUR, 20),
      draftsPerIpHour: num(env.RATE_LIMIT_DRAFTS_PER_IP_HOUR, 60),
      presignPerHour: num(env.RATE_LIMIT_PRESIGN_PER_HOUR, 60),
      claimsPerHour: num(env.RATE_LIMIT_CLAIMS_PER_HOUR, 10),
      recipientWritesPerHour: num(env.RATE_LIMIT_RECIPIENT_WRITES_PER_HOUR, 60),
    },
  };
}
