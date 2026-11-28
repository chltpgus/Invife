# Invife 백엔드

하객 RSVP, 제작자 에디터, 공개 초대장 JSON을 한 **NestJS 장기 실행 서버**에서 제공한다. 데이터베이스와 로그인은 Supabase(Postgres + Auth)다. 사진 변환은 이 프로세스의 `sharp`가 한다. 서버리스·Edge 배포 대상이 아니다.

경로는 프론트가 이미 쓰는 베이스를 그대로 둔다.

- `POST /functions/v1/rsvp-context`
- `POST /functions/v1/rsvp`
- `GET /v1/invitations`
- `GET /v1/invitations/:slug`
- 에디터는 [`docs/api/editor-api-contract.md`](../docs/api/editor-api-contract.md)

하객 응답 형식은 [`docs/api/guest-data-contract.md`](../docs/api/guest-data-contract.md)가 기준이다.

## 로컬에서 돌리기

의존성:

```bash
cd backend
npm install
```

### Supabase CLI (Docker 가 있을 때)

```bash
npx supabase start
npx supabase status
```

`supabase/config.toml`은 익명 로그인과 manual linking을 켜 둔다. 나온 DB URL·JWT secret을 `.env`에 넣는다. 예시는 `.env.example`.

```bash
npm run db:migrate
npm run seed:demo
npm run dev
```

`npm run dev`와 `npm run start:dev`는 파일 변경을 감시한다. CI와 운영 빌드는 다음 명령을 쓴다.

```bash
npm run typecheck
npm test
npm run build
npm start
```

`npm run build`는 Node 20용 ESM을 `dist/index.js`로 만들고, `npm start`가 그 파일을 장기 실행한다.

마이그레이션은 **슈퍼유저**로 적용한다. `security definer` 함수 소유자가 테이블 소유자가 아니면 하객 RPC가 RLS에 막힌다. `ADMIN_DATABASE_URL`이 그 접속이다. 앱 런타임은 `DATABASE_URL`의 `invife_app`(NOINHERIT, RLS 적용)이다.

`supabase/testing/auth-stub.sql`은 순정 Postgres용이다. `auth.uid()`가 이미 있으면 마이그레이션 스크립트가 이 파일을 건너뛴다. 실제 Supabase에 적용하면 `auth.uid()`가 바뀐다.

### Docker 없이 (이 저장소의 자동 테스트와 같은 방법)

Postgres 16과 역할 `invife_app`(로그인, 비밀번호 `invife_app`)만 있으면 된다.

```bash
export ADMIN_DATABASE_URL=postgres://ubuntu@/invife_test?host=/var/run/postgresql
export DATABASE_URL=postgres://invife_app:invife_app@127.0.0.1:5432/invife_test
export SUPABASE_JWT_SECRET=local-dev-jwt-secret-change-me
export INVIFE_LINK_SECRET=local-dev-link-secret-change-me
npm run db:migrate
npm test
npm run dev
```

`npm test`는 `invife_test` 데이터베이스를 지우고 다시 만든다. 로컬 Postgres의 `ubuntu` 슈퍼유저와 유닉스 소켓(`/var/run/postgresql`)을 쓴다.

## 환경 변수

| 이름 | 역할 |
|---|---|
| `DATABASE_URL` | 앱 역할 `invife_app` |
| `ADMIN_DATABASE_URL` | 마이그레이션·시드·보관 작업의 슈퍼유저 |
| `SUPABASE_JWT_SECRET` | Auth 가 서명하는 access token 검증 |
| `INVIFE_LINK_SECRET` | 개인·공용 RSVP 토큰 HMAC. DB에는 SHA-256만 저장 |
| `TURNSTILE_SECRET_KEY` | 하객 공용 초대장·공용 RSVP 링크의 첫 제출 검증. 비우면 로컬에서 검사를 생략. 운영에서는 필수. 비회원 초안은 이 서버가 아니라 Supabase Auth CAPTCHA 가 맡는다 |
| `R2_*` | 넷이 모두 있으면 서명 URL. 아니면 `PUT /v1/editor/uploads/:token` |
| `KAKAO_EMAIL_WEBHOOK` | 호스트 삭제 안내 발송 웹훅. 비우면 로그만 남기고 outbox는 `skipped`. 채널은 미정 |
| `BUDGET_ALERT_WEBHOOK` | 운영 예산 알림(50·80·100%) 웹훅. 평범한 JSON POST. 비우면 로그만 남기고 `skipped`. URL 은 배포 때 받는다 |
| `JOBS_IN_PROCESS` | `true`면 이 서버가 보관 작업·예산 알림을 직접 돈다. 기본 `false`(외부 cron) |
| `RETENTION_HOUR_KST` | 서버 안 보관 작업 시각. 기본 3 |
| `RETENTION_DRY_RUN` | `true`면 보관 작업을 롤백 모드로만 돈다. 아무것도 지우지 않는다 |
| `BUDGET_ALERT_INTERVAL_MINUTES` | 서버 안 예산 알림 주기. 기본 15 |
| `STATIC_REBUILD_TOKEN` | 정적 재생성 워커의 Bearer. 비우면 `GET /v1/rebuilds` 는 404. 브라우저에 넣지 않는다 |
| `CORS_ORIGINS` | 쉼표로 구분. `Retry-After`를 노출한다 |
| `RATE_LIMIT_*` | 비우면 계약의 기본 횟수 |

`PORT` 기본값은 `.env.example`을 따른다. 애플리케이션 프로세스는 `DATABASE_URL`만 사용한다. `ADMIN_DATABASE_URL`은 마이그레이션·시드·보관 작업에만 전달한다.

## NestJS 구조

- `src/app.module.ts`, `src/app.ts`: 루트 모듈, CORS, 전역 guard/interceptor/filter, 애플리케이션 생성
- `src/guest/guest.module.ts`: 하객 `rsvp-context`·RSVP controller/service
- `src/editor/editor.module.ts`: 세션, 초대장, 자동 저장, 발행, 설정, 명단, 정적 재생성 큐 controller/service
- `src/photos/photos.module.ts`: 업로드, 비동기 변환, 사진 상태 controller/service
- `src/public-invitations/public-invitations.module.ts`: 인증 없는 공개 목록·상세
- `src/jobs/jobs.module.ts`: `JOBS_IN_PROCESS=true`일 때 보관 작업(매일)·예산 알림(주기)을 advisory lock 안에서 돈다
- `src/jobs/retention.ts`, `src/jobs/budget.ts`: 보관 작업(드라이런 포함)과 예산 알림 발송. CLI는 `run-retention.ts`, `run-budget.ts`
- `src/notify/notifier.ts`: 발송 자리. 기본 `LogNotifier`(보내지 않음), 웹훅이 있으면 `WebhookNotifier`
- `src/shared/auth.guard.ts`: Supabase Bearer JWT와 익명 세션 검증. 어드민 판단은 기존 DB 경계의 `app_metadata.role`
- `src/shared/etag.interceptor.ts`: 에디터 응답의 계약 `ETag`
- `src/shared/http.filter.ts`: `HttpError`·Postgres 오류·잘못된 JSON을 계약의 `error.code` 형태로 변환
- `src/editor/service.ts`, `src/guest/service.ts`: 기존 계약·트랜잭션·RLS 호출을 유지하는 도메인 서비스

## 운영 배포

1. Node 20 이상 이미지에서 `npm ci && npm run build`를 실행한다.
2. 런타임 이미지에는 production 의존성, `dist/`, `package.json`, `package-lock.json`을 둔다.
3. 위 환경 변수를 주입하고 `npm start`를 실행한다. 프로세스는 HTTP 포트를 계속 열고 있어야 하며, 플랫폼의 restart policy를 켠다.
4. 같은 리전에 Supabase와 R2를 두고, 종료 시 정상 종료 시간을 준다. 사진 변환은 API 프로세스 안에서 예약되므로 요청 직후 프로세스를 동결하는 serverless 환경은 지원하지 않는다.
5. `npm run job:photos`, `npm run job:retention`(매일 03:00 KST), `npm run job:budget`(15분마다)은 별도 스케줄러에서 같은 릴리스 이미지로 실행한다. 스케줄러가 없으면 `JOBS_IN_PROCESS=true`로 이 서버가 직접 돈다. 둘 다 켜도 advisory lock 으로 한 번만 돈다.

프록시는 원래 `Host`, `Authorization`, `Content-Type`, `If-Match`, `X-Forwarded-For`를 전달하고 `ETag`, `Retry-After`, `Cache-Control`을 변경하지 않아야 한다.

토큰·시크릿·하객 이름은 로그에 남기지 않는다. 오류 응답은 `error.code`만 내려 준다.

## 사진

`POST .../photos/:id/complete` 는 `202` 로 바로 돌아오고, 변환은 그 다음 같은 프로세스에서 돈다. 상태는 `GET /v1/editor/invitations/:id/photos` 로 본다. 변환이 끝나도 초대장 `etag` 는 바뀌지 않는다. 상태 응답의 `etag` 는 그 초대장 값이다. 크롭과 필터는 변종에 구워지며, 다시 만드는 동안 이전 파일을 그대로 준다. 파이프라인은 `src/photos/process.ts`다.

1. 원본을 회전하고 가로 2400 이하의 WebP 마스터로 둔다. 필터는 마스터에 넣지 않는다.
2. 800 / 1200 / 1600 / 썸네일(400) WebP에 `original` · `warm` · `mono`를 적용한다.
3. 16px LQIP data URL을 만든다. 짧은 변이 800 미만이면 `lowQuality`만 표시하고 거절하지는 않는다.
4. 원본 객체는 지운다.

R2가 없으면 파일은 `DATA_DIR` 아래 `inv/{invitationId}/{photoId}/`에 있다. 실패한 건은 `npm run job:photos`가 마스터가 있을 때 변종만 다시 만든다. HEIC는 서버 libvips가 HEIF를 열 수 있을 때만 된다.

## 보관

`npm run job:retention` → `public.run_retention` → 퍼지된 발행 초대장의 정적 페이지 내리기 큐(`unpublish`) → R2 prefix 삭제 → 삭제 안내 outbox 발송 → 예산 알림 발송.

`npm run job:retention:dry-run`(또는 `RETENTION_DRY_RUN=true`)은 같은 SQL을 트랜잭션 안에서 돌리고 롤백한다. 무엇을 안내·퍼지·삭제할지 JSON으로만 출력하고 DB·저장소·발송은 건드리지 않는다. 운영에서 처음 켤 때 먼저 돌려 본다.

- 안내 시각: 삭제 예정일 `purge_delay_days`(기본 30)에서 `purge_notice_lead_days`(기본 7)일 전. 이미 지났어도 한 번은 안내한 뒤 지운다.
- 기본으로 사진·하객 응답·수신자·회수된 토큰만 지운다.
- `purge_include_host_contact`, `purge_include_accounts`는 `false`다(아래 제품 결정).
- 채널 기본값은 `dashboard`, `kakao_email`. 대시보드 배너(`host_notices`)는 항상 쌓인다. 이메일은 `auth.users.email`이 있고 `KAKAO_EMAIL_WEBHOOK`이 있을 때만 `WebhookNotifier`가 보낸다. 없으면 로그만 남기고 `skipped`. 카카오 계정은 이메일이 없을 수 있다. 실제 채널(이메일 발송 서비스·카카오 알림·인앱만)은 아직 정하지 않았다. 정해지면 `Notifier` 구현만 바꾼다.
- **호스트·혼주 전화번호와 계좌번호는 일부러 지우지 않는다.** 2026-11-28에 정한 제품 결정이며 TODO가 아니다. 이를 켜는 환경 변수는 없고, `purge_include_host_contact`·`purge_include_accounts`는 `false`로 둔다. 켜려면 새 제품 결정이 먼저다. 30일 뒤에 지우는 것은 사진·받는 사람 명단·RSVP 응답·회수된 토큰이다.
- 초안이 아닌 초대장의 소프트 삭제는 `hard_delete_after_hours`(기본 24) 뒤에 행을 지운다.
- 초안만 가진 익명 사용자는 `anon_draft_ttl_days`(기본 30) 뒤에 지운다.

`pg_cron`으로 SQL만 부르면 R2 객체 삭제, 정적 페이지 내리기 큐, 안내 발송이 빠진다. 운영에서는 `npm run job:retention` 또는 `JOBS_IN_PROCESS=true`를 쓴다. 아래는 노드 작업을 돌릴 수 없을 때의 임시 방법이다. 03:00 KST = 18:00 UTC.

```sql
select cron.schedule(
  'invife-retention',
  '0 18 * * *',
  $$select public.run_retention()$$
);
```

객체 스토리지 정리는 SQL이 아니라 `npm run job:retention`이 한다. cron이 SQL만 부르면 R2 객체가 남는다. 운영에서는 이 스크립트를 같은 시각에 돌린다.

## 광고·지출

`showAds = ads_enabled && !admin && plan === 'free'`. 광고 자리만 있고 광고 스크립트는 이 서버에 없다. 이 서버의 모든 응답은 `Content-Security-Policy: default-src 'none'; frame-ancestors 'none'; base-uri 'none'`, `X-Content-Type-Options: nosniff`, `Referrer-Policy: no-referrer`다. 하객 `/i/*` CSP는 정적 호스트 헤더가 맡는다. `ads_enabled` 기본값은 false라 광고 스크립트는 나가지 않는다. `plan`은 항상 `free`다. 결제는 없다. 전역 스위치는 `PATCH /v1/editor/settings` 이고 `app_metadata.role = 'admin'` 만 바꿀 수 있다.

## 카카오 로그인

에디터 세션은 이 서버가 만들지 않는다. 브라우저는 Supabase Auth 를 직접 쓴다.

1. 대시보드에서 Anonymous sign-ins 와 Manual linking(베타)을 켠다. 로컬은 `supabase/config.toml` 의 `enable_anonymous_sign_ins`, `enable_manual_linking` 이다. 셀프 호스트 Manual linking 은 `GOTRUE_SECURITY_MANUAL_LINKING_ENABLED=true`.
2. Kakao provider 를 켠다. `client_id` 는 카카오 REST API 키(로그인용)다. 브라우저 번들에 넣지 않는다. 리다이렉트 URI 는 `https://<project>.supabase.co/auth/v1/callback` 이다. 추가 허용 주소에 프론트 `/edit/{id}/publish` 를 넣는다.
3. 이 서버의 `SUPABASE_JWT_SECRET` 은 Auth 가 HS256 으로 서명하는 레거시 JWT secret 과 같아야 한다. 비대칭 signing key 만 켠 프로젝트는 이 서버가 검증하지 않는다.
4. 익명 초안을 잇는 순서와, 이미 가입된 카카오 계정의 claim 티켓은 [`docs/api/editor-api-contract.md`](../docs/api/editor-api-contract.md) 3.2 다.

## 비회원 초안 Turnstile

비회원(익명) 초안의 봇 방어는 **Supabase Auth 내장 CAPTCHA(Cloudflare Turnstile)** 가 맡는다. 이 서버는 익명 가입을 만들지 않고, 브라우저가 Supabase 에 직접 `signInAnonymously()` 를 부르기 때문이다. Supabase 문서는 익명 가입에 CAPTCHA 나 Turnstile 을 켜라고 권한다. Turnstile 토큰은 한 번만 쓸 수 있어서, 이 서버가 첫 초안 생성에서 같은 토큰을 다시 검증하려면 위젯을 한 번 더 풀게 해야 한다. 그 이득이 없어 서버 쪽 검증은 두지 않았다. 이 서버는 지금처럼 사용자·IP당 초안 생성 횟수(20/시간, 60/시간)와 지출 상한으로 막는다.

- 프론트: `supabase.auth.signInAnonymously({ options: { captchaToken } })`. 실패하면 Supabase 가 `400` `captcha_failed` 를 준다(이 서버의 오류 코드가 아니다).
- 설정: Supabase Dashboard → Authentication → Bot and Abuse Protection → Enable CAPTCHA protection → Turnstile, Secret key 저장. 이 설정은 프로젝트 전체의 가입·로그인에 적용된다.
- 사이트 키는 프론트의 `NEXT_PUBLIC_TURNSTILE_SITE_KEY`(하객 위젯과 같은 키를 써도 된다). 없으면 위젯을 그리지 않고 `captchaToken` 도 보내지 않는다. 개발에서는 Supabase 쪽 CAPTCHA 를 켜지 않으면 통과한다.
- Supabase 의 익명 가입 IP 제한은 시간당 30회(기본, 대시보드에서 변경)다.

## 정적 초대장

발행·반영·발행 취소·삭제는 `static_rebuilds` 에 한 줄 남기고 응답에 `staticRebuild` 를 준다. 워커는 `STATIC_REBUILD_TOKEN` 으로 `GET /v1/rebuilds` 를 보고 공개 JSON 을 받아 `/i/{slug}/index.html` 을 다시 쓴 뒤 `POST /v1/rebuilds/ack` 한다. 하객 HTML 은 DB 를 읽지 않는다. 절차는 제작자 계약 8.1 이다. 보관 작업이 퍼지한 발행 초대장은 공개 JSON 이 404 가 되므로 같은 큐에 `unpublish` 를 한 번 넣는다.

`spend_cap_cents`가 null이면 막지 않는다. 값을 두면 월 추정 비용이 상한 이상일 때 초안 생성과 사진 서명이 `503 spend_cap`이다. RSVP는 막지 않는다. 50/80/100%에서 `budget_alerts`에 한 번씩 남기고, `npm run job:budget`(또는 서버 안 작업)이 `BUDGET_ALERT_WEBHOOK`으로 한 번 보낸다. 수신처 URL은 배포 때 받는다.

`BUDGET_ALERT_WEBHOOK` 요청은 평범한 `POST`, `Content-Type: application/json`, 인증 헤더 없음이다(URL 자체가 비밀). 2xx면 `sent`, 그 밖이거나 실패하면 `failed`다. 금액은 모두 센트(`spend_cap_cents`와 같은 단위)다.

```json
{
  "kind": "budget_alert",
  "month": "2026-11",
  "thresholdPct": 80,
  "percentUsed": 83,
  "estimatedCents": 83,
  "capCents": 100,
  "blocked": false,
  "timestamp": "2026-11-28T10:00:00.000Z",
  "alertCreatedAt": "2026-11-28T09:58:12.431Z",
  "text": "[Invife] 2026-11 예상 비용이 지출 상한의 80%에 닿았어요\n..."
}
```

`thresholdPct`는 넘은 단계(50·80·100), `percentUsed`는 실제 비율(내림, 상한이 없으면 `null`), `estimatedCents`는 이번 달 추정 비용, `capCents`는 상한, `blocked`가 `true`면 초안 생성·사진 업로드가 `503 spend_cap`이다. `timestamp`는 보낸 시각, `alertCreatedAt`은 알림이 쌓인 시각(둘 다 ISO 8601 UTC)이다. `text`는 Slack처럼 `text` 필드를 쓰는 수신처를 위한 사람이 읽는 요약이다. 어드민은 `GET /v1/editor/admin/usage`로 이번 달 카운터·상한·알림 상태를 본다. 상한·단가는 SQL로 `private.app_settings`의 `spend_cap_cents`, `estimate_cents_per_mb`, `estimate_cents_per_draft`를 바꾼다. 이 카운터는 클라우드 청구서를 대체하지 않는다. Supabase와 R2 결제 알림을 따로 켠다.

## 테스트

```bash
npm test
npm run typecheck
```

RLS는 `invife_app`으로 `set local role authenticated` 한 뒤 본다. 슈퍼유저는 RLS를 통과하므로 권한 단정에 쓰지 않는다.
