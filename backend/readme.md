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

권장 흐름은 **Supabase CLI 하나**다. `npx supabase start` 가 마이그레이션과 `supabase/seed.sql` 을 직접 적용하므로 `npm run db:migrate` 는 돌리지 않는다(돌려도 `supabase_migrations.schema_migrations` 를 읽고 건너뛴다). `db:migrate` 는 Docker 없이 순정 Postgres 를 쓸 때와 운영 적용용이다.

### 1. 준비

- Node 20 이상, Docker(Docker Desktop 또는 엔진)
- 카카오 로그인까지 볼 때만: `supabase start` 를 띄우는 셸에 `KAKAO_CLIENT_ID`, `KAKAO_CLIENT_SECRET` 을 export 한다. `supabase/config.toml` 이 `env(KAKAO_CLIENT_ID)`, `env(KAKAO_CLIENT_SECRET)` 로 **셸 환경에서** 읽는다. `.env` 파일이 아니다. 기본은 `[auth.external.kakao] enabled = false` 라 없어도 뜬다.

```bash
cd backend
npm install
cp .env.example .env
```

### 2. Supabase 띄우기

```bash
npx supabase start     # Postgres 54322, API 54321, Studio 54323. 마이그레이션·seed.sql 적용
npx supabase status    # API URL, DB URL, JWT secret
```

`.env` 에 `SUPABASE_URL=http://127.0.0.1:54321` 과 `SUPABASE_JWT_SECRET`(status 의 JWT secret)을 넣는다. 서버는 HS256 토큰은 JWT secret 으로, ES256/RS256 토큰은 `SUPABASE_URL/auth/v1/.well-known/jwks.json` 으로 검증하므로 CLI 버전이 어느 쪽으로 서명해도 된다.

DB 를 처음부터 다시: `npx supabase db reset`(마이그레이션·seed 를 다시 적용). 그 뒤 3·4 를 다시 한다.

### 3. 앱 역할 로그인 켜기 (로컬 전용)

마이그레이션은 `invife_app` 을 **NOLOGIN·비밀번호 없이** 만든다. 운영 비밀번호를 SQL 에 넣지 않기 위해서다. 로컬에서만 다음으로 LOGIN 과 비밀번호를 켠다.

```bash
set -a; . ./.env; set +a      # 또는 직접 export
npm run db:local-role         # ADMIN_DATABASE_URL 로 접속해 INVIFE_APP_PASSWORD 를 설정
```

`INVIFE_APP_PASSWORD` 는 `DATABASE_URL` 의 비밀번호와 같아야 한다(예시는 둘 다 `invife_app`). 스크립트는 `NODE_ENV=production` 이거나 `ADMIN_DATABASE_URL` 이 localhost·127.0.0.1·유닉스 소켓이 아니면 멈춘다. 운영 `invife_app` 비밀번호는 Supabase 콘솔·비밀 관리자에서 따로 정한다.

### 4. 데모 데이터

```bash
npm run seed:demo
```

`INVIFE_LINK_SECRET` 으로 개인·공용 RSVP 토큰 해시를 만들어 넣는다. 출력의 링크를 프론트에서 연다.

### 5. 서버

```bash
npm run dev                  # 파일 감시. http://localhost:8787
curl localhost:8787/health         # 살아 있음: 200 {"status":"ok"}
curl localhost:8787/health/ready   # DB 까지: 200, DB 가 안 되면 503
```

`INVIFE_PUBLIC_BASE_URL` 을 비우면 `http://localhost:${PORT}` 다. R2 를 설정하지 않은 개발 환경에서는 업로드한 사진을 이 서버가 `GET /inv/{invitationId}/{photoId}/{w800|w1200|w1600|thumb}.webp` 로 준다(`DATA_DIR` 에서 읽음, 원본·master 는 주지 않음, `NODE_ENV=production`·R2 설정·`SERVE_LOCAL_MEDIA=false` 면 404). 프론트는 `NEXT_PUBLIC_R2_BASE_URL=http://localhost:8787` 로 둔다.

### 6. 정적 재생성 워커

하객 페이지 `/i/{slug}/` 는 프론트 정적 빌드다. 발행·반영·발행 취소·삭제가 큐에 쌓이면 워커가 빌드를 다시 돌린다. 서버와 워커에 같은 `STATIC_REBUILD_TOKEN` 을 둔다.

```bash
# 서버 .env 에 STATIC_REBUILD_TOKEN=local-rebuild-token 을 넣고 다시 띄운 뒤
STATIC_REBUILD_TOKEN=local-rebuild-token npm run worker:rebuild           # 5초마다 폴링
STATIC_REBUILD_TOKEN=local-rebuild-token npm run worker:rebuild -- --once # 한 번만
```

한 번의 폴링은 이렇다.

1. `GET {API}/v1/rebuilds?limit=100` (`Authorization: Bearer $STATIC_REBUILD_TOKEN`)
2. `unpublish`·`delete` 는 `{REBUILD_OUT_DIR}/i/{slug}/` 를 바로 지운다. `publish`·`apply` 는 `documentPath` 가 열리는지 본다.
3. `GET /v1/invitations`(인증 없음)가 빈 목록이면 `next build` 가 실패하므로 명령을 건너뛴다.
4. 공개 slug 가 있으면 배치마다 한 번 `REBUILD_COMMAND`(기본 `npm run build`)를 `REBUILD_CWD`(기본 `../frontend`)에서 돌린다. 환경에 `NEXT_PUBLIC_DATA_SOURCE=api`, `NEXT_PUBLIC_API_BASE_URL={API}`, `NEXT_PUBLIC_R2_BASE_URL={API}`(이미 있으면 그 값)를 넣는다. 프론트 빌드는 목록의 slug 마다 `GET /v1/invitations/{slug}` 를 받아 `out/i/{slug}/` 를 만든다.
5. 명령이 성공하거나 빈 목록으로 건너뛰면 `POST /v1/rebuilds/ack {"ids":[...]}`. 실패하면 ack 하지 않아 다음 폴링에서 다시 한다.

| 이름 | 기본 | 뜻 |
|---|---|---|
| `REBUILD_API_BASE_URL` | `INVIFE_PUBLIC_BASE_URL`, 없으면 `http://localhost:${PORT}` | 큐와 공개 JSON 을 읽을 API |
| `REBUILD_CWD` | `../frontend` | 빌드 명령을 돌릴 폴더 |
| `REBUILD_OUT_DIR` | `{REBUILD_CWD}/out` | 지울 정적 출력 폴더 |
| `REBUILD_COMMAND` | `npm run build` | `none` 이면 지우기와 ack 만 |
| `REBUILD_POLL_MS` | `5000` | 폴링 주기(최소 1000) |

빌드된 사이트는 `npx serve ../frontend/out` 처럼 정적 서버로 연다. 이 워커는 로컬·단일 서버용이다. 운영 배포(CDN 업로드 등)는 같은 계약으로 따로 만든다.

### 7. 빌드·검사

```bash
npm run typecheck
npm test
npm run build      # dist/index.js (Node 20 ESM)
npm start
```

마이그레이션은 **슈퍼유저**로 적용한다. `security definer` 함수 소유자가 테이블 소유자가 아니면 하객 RPC가 RLS에 막힌다. `ADMIN_DATABASE_URL`이 그 접속이다. 앱 런타임은 `DATABASE_URL`의 `invife_app`(NOINHERIT, RLS 적용)이다.

### Docker 없이 (순정 Postgres)

Postgres 16 이상이면 된다. `supabase/testing/auth-stub.sql` 이 `auth` 스키마 흉내를 낸다(`auth.uid()` 가 이미 있으면 건너뛴다. 실제 Supabase 에 적용하지 않는다).

```bash
export ADMIN_DATABASE_URL=postgres://$USER@/invife_dev?host=/var/run/postgresql
export DATABASE_URL=postgres://invife_app:invife_app@127.0.0.1:5432/invife_dev
export INVIFE_APP_PASSWORD=invife_app
export SUPABASE_JWT_SECRET=local-dev-jwt-secret-change-me
export INVIFE_LINK_SECRET=local-dev-link-secret-change-me
createdb invife_dev
npm run db:migrate
npm run db:local-role
npm run seed:demo
npm run dev
```

이 방법에는 Supabase Auth 가 없어 브라우저 로그인은 안 된다. API 는 `SUPABASE_JWT_SECRET` 으로 직접 서명한 토큰으로 부른다.

## 환경 변수

| 이름 | 역할 |
|---|---|
| `DATABASE_URL` | 앱 역할 `invife_app` |
| `ADMIN_DATABASE_URL` | 마이그레이션·시드·보관 작업의 슈퍼유저 |
| `SUPABASE_JWT_SECRET` | 레거시 HS256 access token 검증. 비우면 HS256 토큰을 거절 |
| `SUPABASE_URL` | 있으면 ES256/RS256 토큰을 `{SUPABASE_URL}/auth/v1/.well-known/jwks.json` 으로 검증(10분 캐시, `kid` 로 키 선택) |
| `SUPABASE_JWKS_URL` | JWKS 주소를 직접 지정(선택) |
| `INVIFE_APP_PASSWORD` | `npm run db:local-role` 만 읽는 로컬 `invife_app` 비밀번호. 서버는 읽지 않는다 |
| `INVIFE_PUBLIC_BASE_URL` | 이 API 의 공개 주소. 비우면 `http://localhost:${PORT}` |
| `SERVE_LOCAL_MEDIA` | `false` 면 개발에서도 `GET /inv/...` 를 끈다. 운영·R2 에서는 늘 꺼짐 |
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
| `REBUILD_*` | `npm run worker:rebuild` 설정(「6. 정적 재생성 워커」) |
| `TRUST_PROXY_HOPS` | 이 서버 앞에 둔 **신뢰하는 프록시 단 수**. 기본 `0`(X-Forwarded-For 무시, 소켓 주소 사용). 1~10 정수만 받고 그 밖의 값은 0. 「프록시 뒤에서」 |
| `REQUEST_LOG` | `false` 면 요청 로그를 끈다. 기본 켬(「요청 로그」) |
| `CORS_ORIGINS` | 쉼표로 구분. `Retry-After`, `X-Request-Id`를 노출한다 |
| `RATE_LIMIT_*` | 비우면 계약의 기본 횟수 |

`PORT` 기본값은 8787 이다. 애플리케이션 프로세스는 `DATABASE_URL`만 사용한다. `ADMIN_DATABASE_URL`은 마이그레이션·시드·보관 작업에만 전달한다.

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
- `src/shared/request-log.ts`: 요청마다 JSON 한 줄 로그와 `X-Request-Id`(「요청 로그」)
- `src/http.ts`: `clientIp()` 가 `TRUST_PROXY_HOPS` 로 IP별 제한 키를 고른다(「프록시 뒤에서」)
- `scripts/load-test.ts`, `scripts/security-check.ts`: 수동 부하 시험·보안 점검(「수동 점검」). CI 에서 돌리지 않는다
- `src/shared/etag.interceptor.ts`: 에디터 응답의 계약 `ETag`
- `src/shared/http.filter.ts`: `HttpError`·Postgres 오류·잘못된 JSON·Nest 프레임워크 예외(없는 경로는 `404 not_found`)를 계약의 `error.code` 형태로 변환
- `src/health/health.module.ts`: `GET /health`(살아 있음), `GET /health/ready`(DB 확인)
- `src/media/media.module.ts`: 개발 전용 `GET /inv/...` 로컬 사진
- `src/auth/jwt.ts`: HS256(secret)·ES256/RS256(JWKS) 토큰 검증
- `src/rebuild/worker.ts`, `src/scripts/rebuild-worker.ts`: 로컬 정적 재생성 워커
- `src/scripts/local-role.ts`: 로컬 `invife_app` LOGIN·비밀번호
- `src/editor/service.ts`, `src/guest/service.ts`: 기존 계약·트랜잭션·RLS 호출을 유지하는 도메인 서비스

## 요청 로그

요청마다 stdout 에 JSON 한 줄을 남긴다. 응답이 끝날 때 한 번이다.

```json
{"ts":"2026-11-28T12:00:00.000Z","level":"info","msg":"request","requestId":"…","method":"POST","route":"/functions/v1/rsvp","status":200,"latencyMs":12.3,"user":"1a2b3c4d5e6f"}
```

- `route` 는 Express 경로 **템플릿**이다(`/v1/editor/uploads/:token`). 실제 경로·쿼리·헤더·본문·IP 는 남기지 않아서 슬러그, `/s/{token}`·RSVP 토큰, 이름, 전화번호, 계좌번호, `Authorization` 이 로그에 들어갈 수 없다. 라우트가 없으면 `(unmatched)`.
- `user` 는 사용자 id 를 `INVIFE_LINK_SECRET` 키로 HMAC-SHA256 한 앞 12자(로그끼리 같은 사용자를 묶을 수는 있지만 id 를 알 수 없다). 인증이 없으면 `null`.
- `requestId` 는 `X-Request-Id` 가 `[A-Za-z0-9._-]{8,64}` 이면 그대로, 아니면 UUID 를 새로 만든다. 같은 값을 응답 `X-Request-Id` 헤더로 돌려준다(CORS 에도 노출).
- `REQUEST_LOG=false` 로 끈다. 헤더는 계속 붙는다. 테스트(`test/launch-prep.test.ts`)가 민감한 값이 로그에 없는 것을 확인한다.

## 프록시 뒤에서

IP 별 제한(`rsvp-context` 분당, 공용 RSVP, 비회원 초안 생성)은 `clientIp()` 가 고른 주소로 건다. 클라이언트가 보낸 `X-Forwarded-For` 는 마음대로 쓸 수 있어서, 기본(`TRUST_PROXY_HOPS=0`)은 이 헤더를 **무시하고** 소켓 주소를 쓴다.

| `TRUST_PROXY_HOPS` | 쓰는 주소 |
|---|---|
| `0`(기본) | 소켓 주소. `::ffff:1.2.3.4` 는 `1.2.3.4` 로 맞춘다 |
| `N`(1~10) | `X-Forwarded-For` 의 **오른쪽에서 N번째** 항목 |
| 항목이 N개보다 적거나 IP 가 아님 | 소켓 주소 |

- 서버에 직접 붙는 환경(로컬, 프록시 없음)은 `0`.
- 앞에 프록시가 N단 있고 각 단이 자기가 본 주소를 `X-Forwarded-For` 오른쪽에 덧붙인다면 `N`. 프록시 단 수는 호스팅이 정해진 뒤에 호스팅 문서로 확인해서 넣는다. **호스팅 전에는 `0` 으로 둔다.**
- 틀린 값의 결과: 실제보다 크면(`0` 이어야 하는데 `1`) 클라이언트가 `X-Forwarded-For` 를 바꿔 제한을 피한다. 실제보다 작으면(프록시가 있는데 `0`) 모든 요청이 프록시 주소 하나로 묶여 한 사람이 쓴 횟수가 모두를 막는다.
- 확인은 `npm run security:check` 의 X-Forwarded-For 항목이다(아래).

## 수동 점검

둘 다 의존성 없이 Node 20 `fetch` 로 돌고 CI 에서 돌리지 않는다. 실행 중인 서버를 가리킨다.

```bash
# 부하 시험: public 목록·상세, rsvp-context, 공용 RSVP 제출
npm run load:test -- --base http://localhost:8787 --duration 20 --concurrency 20 [--scenario all|public|context|rsvp] [--slug <공개 슬러그>] [--max-p95-ms 300]

# 보안 점검: 헤더, 없는 경로 404, 에디터 인증, 어드민 403, CORS, X-Forwarded-For 위조
CHECK_USER_TOKEN=<어드민이 아닌 사용자의 access token> npm run security:check -- --base http://localhost:8787 [--context-limit 60] [--skip-xff]
```

- 부하 시험은 처리량·지연을 보려는 것이어서 **시험용 서버를 `RATE_LIMIT_CONTEXT_PER_MINUTE`, `RATE_LIMIT_PUBLIC_PER_10_MIN`, `RATE_LIMIT_PUBLIC_PER_HOUR` 를 크게 올려 띄워서** 돌린다. 기본 한도에서는 429 가 대부분이다(429 는 오류가 아니라 따로 센다). 5xx·네트워크 오류가 있거나 p95 가 `--max-p95-ms` 를 넘으면 종료 코드 1.
- `rsvp` 시나리오는 응답 행을 실제로 만든다. `localhost` 가 아닌 주소는 `--allow-remote` 없이는 멈춘다. **운영 DB 에 돌리지 않는다.**
- 보안 점검의 X-Forwarded-For 항목은 헤더를 바꿔 가며 `rsvp-context` 를 `--context-limit`+10 번 부른다. 429 가 오면 통과(헤더를 무시함)다. `TRUST_PROXY_HOPS≠0` 인 서버에 직접 붙으면 실패하는 것이 맞다. 프록시 뒤 서버는 프록시 주소로 점검하고 `--skip-xff` 로 끈다.
- 어드민 403 점검은 `CHECK_USER_TOKEN` 이 있을 때만 한다. 토큰은 환경 변수로만 받고 출력하지 않는다.

## 백업·복구

백업 종류, `pg_dump` 절차, R2 사진 백업, 복구 훈련 체크리스트는 [docs/backup-restore.md](docs/backup-restore.md)다. 플랫폼 백업(Supabase 일일 백업·PITR)과 별개로, 앱 데이터만 담은 논리 덤프를 정기적으로 받아 다른 곳에 둔다. `INVIFE_LINK_SECRET` 은 DB 백업으로 복구되지 않으니 비밀 관리자에 따로 보관한다.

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
- 초안만 가진 익명 사용자(발행 이력 없음)는 `private.app_settings.anon_draft_ttl_days`(기본 **7일**, 2026-11-28 결정. 이전 30일) 뒤에 지운다. 바꾸려면 SQL로 `update private.app_settings set anon_draft_ttl_days = N where id = 1`(1 이상).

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
3. 토큰 검증: 헤더 `alg` 가 HS256 이면 `SUPABASE_JWT_SECRET`(레거시 JWT secret), ES256·RS256 이면 `SUPABASE_URL` 의 JWKS(`/auth/v1/.well-known/jwks.json`)에서 `kid` 로 고른 공개 키다. JWKS 는 10분 캐시하고, 모르는 `kid` 가 오면 30초 간격 이내로만 다시 받는다. 새 signing key 로 바꾸기 전에 `SUPABASE_URL` 을 넣어 둔다. 그 밖의 `alg` 는 401 이다.
4. 익명 초안을 잇는 순서와, 이미 가입된 카카오 계정의 claim 티켓은 [`docs/api/editor-api-contract.md`](../docs/api/editor-api-contract.md) 3.2 다.

## 비회원 초안 Turnstile

비회원(익명) 초안의 봇 방어는 **Supabase Auth 내장 CAPTCHA(Cloudflare Turnstile)** 가 맡는다. 이 서버는 익명 가입을 만들지 않고, 브라우저가 Supabase 에 직접 `signInAnonymously()` 를 부르기 때문이다. Supabase 문서는 익명 가입에 CAPTCHA 나 Turnstile 을 켜라고 권한다. Turnstile 토큰은 한 번만 쓸 수 있어서, 이 서버가 첫 초안 생성에서 같은 토큰을 다시 검증하려면 위젯을 한 번 더 풀게 해야 한다. 그 이득이 없어 서버 쪽 검증은 두지 않았다. 이 서버는 지금처럼 사용자·IP당 초안 생성 횟수(20/시간, 60/시간)와 지출 상한으로 막는다.

- 프론트: `supabase.auth.signInAnonymously({ options: { captchaToken } })`. 실패하면 Supabase 가 `400` `captcha_failed` 를 준다(이 서버의 오류 코드가 아니다).
- 설정: Supabase Dashboard → Authentication → Bot and Abuse Protection → Enable CAPTCHA protection → Turnstile, Secret key 저장. 이 설정은 프로젝트 전체의 가입·로그인에 적용된다.
- 사이트 키는 프론트의 `NEXT_PUBLIC_TURNSTILE_SITE_KEY`(하객 위젯과 같은 키를 써도 된다). 없으면 위젯을 그리지 않고 `captchaToken` 도 보내지 않는다. 개발에서는 Supabase 쪽 CAPTCHA 를 켜지 않으면 통과한다.
- Supabase 의 익명 가입 IP 제한은 시간당 30회(기본, 대시보드에서 변경)다.

## 정적 초대장

발행·반영·발행 취소·삭제는 `static_rebuilds` 에 한 줄 남기고 응답에 `staticRebuild` 를 준다. 워커는 `STATIC_REBUILD_TOKEN` 으로 `GET /v1/rebuilds` 를 보고 공개 JSON 을 받아 `/i/{slug}/index.html` 을 다시 쓴 뒤 `POST /v1/rebuilds/ack` 한다. 로컬 워커는 `npm run worker:rebuild`(「6. 정적 재생성 워커」)다. 하객 HTML 은 DB 를 읽지 않는다. 절차는 제작자 계약 8.1 이다. 보관 작업이 퍼지한 발행 초대장은 공개 JSON 이 404 가 되므로 같은 큐에 `unpublish` 를 한 번 넣는다.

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

`npm test` 는 테스트 DB(기본 `invife_test`)를 **지우고 다시 만든다**. 슈퍼유저로 접속하고, 역할 `invife_app` 이 없으면 만들고 LOGIN·비밀번호를 켠다. 접속은 환경 변수로 고른다.

| 이름 | 기본 |
|---|---|
| `TEST_PGHOST` | `/var/run/postgresql` (유닉스 소켓 폴더 또는 호스트) |
| `TEST_PGPORT` | `5432` (CI 와 같음) |
| `TEST_PGUSER` / `TEST_PGPASSWORD` | `ubuntu` / 없음 |
| `TEST_PGDATABASE` | `invife_test` |
| `TEST_APP_HOST` / `TEST_APP_PASSWORD` | `127.0.0.1` / `invife_app` (`invife_app` 이 TCP 로 붙는 곳) |

기본값은 CI(`sudo -u ubuntu npm test`, 5432)에 맞춰 두었다. 로컬에서는 5432 에 다른 Postgres 가 있을 수 있으니 **테스트 전용 Postgres 를 다른 포트(예: 55432)에 띄우고 `TEST_PGPORT` 로 고르는 것을 권한다.** `supabase start` 의 DB(54322)를 가리키지 않는다. 예:

```bash
initdb -D ~/pg-invife-test -U "$USER" --auth=trust
pg_ctl -D ~/pg-invife-test -o "-p 55432 -k /tmp" -l ~/pg-invife-test.log start
TEST_PGHOST=/tmp TEST_PGPORT=55432 TEST_PGUSER="$USER" npm test
```

Docker 라면 `docker run -d --name invife-test-pg -p 55432:5432 -e POSTGRES_USER=postgres -e POSTGRES_HOST_AUTH_METHOD=trust postgres:16` 뒤 `TEST_PGHOST=127.0.0.1 TEST_PGPORT=55432 TEST_PGUSER=postgres npm test`.


RLS는 `invife_app`으로 `set local role authenticated` 한 뒤 본다. 슈퍼유저는 RLS를 통과하므로 권한 단정에 쓰지 않는다.
