export type Config = {
  port: number;
  databaseUrl: string;
  /** HS256(레거시 JWT secret·공유 시크릿 서명 키) 검증용. 비우면 HS256 토큰은 거절한다. */
  jwtSecret: string;
  /** Supabase 프로젝트 URL. 비대칭 서명 키(ES256·RS256) JWKS 를 여기서 찾는다. */
  supabaseUrl: string;
  /** 비우면 JWKS 를 쓰지 않는다. 기본 `${supabaseUrl}/auth/v1/.well-known/jwks.json` */
  jwksUrl: string;
  linkSecret: string;
  publicBaseUrl: string;
  corsOrigins: string[];
  /**
   * 우리 앞에 신뢰하는 프록시가 몇 단인가. 기본 0 이면 X-Forwarded-For 를 무시하고 소켓 주소로 속도 제한을 건다.
   * 호스팅이 정해지면 그 앞단 수를 넣는다(readme 「프록시 뒤에서」). 값이 틀리면 제한을 피하거나 모두가 한 주소로 묶인다.
   */
  trustProxyHops: number;
  /** 요청마다 JSON 한 줄(메서드·경로 템플릿·상태·지연·요청 id·사용자 해시)을 남긴다. REQUEST_LOG=false 로 끈다 */
  requestLog: boolean;
  dataDir: string;
  /** R2 가 없고 운영이 아닐 때만 GET /inv/... 로 DATA_DIR 사진을 준다 */
  serveLocalMedia: boolean;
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
  const port = num(env.PORT, 8787);
  const supabaseUrl = trimSlash(env.SUPABASE_URL ?? '');
  const production = env.NODE_ENV === 'production';
  return {
    port,
    databaseUrl: env.DATABASE_URL ?? '',
    jwtSecret: env.SUPABASE_JWT_SECRET ?? '',
    supabaseUrl,
    jwksUrl: env.SUPABASE_JWKS_URL || (supabaseUrl ? `${supabaseUrl}/auth/v1/.well-known/jwks.json` : ''),
    linkSecret: env.INVIFE_LINK_SECRET ?? '',
    // 업로드 URL 이 PORT 를 따라가게 한다. 운영은 반드시 공개 주소를 넣는다.
    publicBaseUrl: trimSlash(env.INVIFE_PUBLIC_BASE_URL || `http://localhost:${port}`),
    corsOrigins: (env.CORS_ORIGINS || 'http://localhost:3000')
      .split(',')
      .map((item) => item.trim())
      .filter(Boolean),
    trustProxyHops: hops(env.TRUST_PROXY_HOPS),
    requestLog: (env.REQUEST_LOG ?? 'true').trim().toLowerCase() !== 'false',
    dataDir: env.DATA_DIR || '.data',
    serveLocalMedia: !r2Ready && !production && (env.SERVE_LOCAL_MEDIA ?? 'true').trim().toLowerCase() !== 'false',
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

/** 0–10 의 정수. 비었거나 이상한 값이면 0(헤더를 믿지 않는다). */
function hops(value: string | undefined): number {
  const parsed = Number(value);
  return Number.isInteger(parsed) && parsed >= 1 && parsed <= 10 ? parsed : 0;
}
