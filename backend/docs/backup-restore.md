# 백업·복구

호스팅 업체와 무관하게 적는다. 백엔드의 상태는 세 곳에 있다.

| 무엇 | 어디 | 다시 만들 수 있나 |
|---|---|---|
| 초대장·받는 사람·RSVP·설정·사용량(`public`, `private`) 과 사용자(`auth.users`) | Supabase Postgres | **없다. 백업이 유일한 사본이다** |
| 사진 `inv/{invitationId}/{photoId}/…` | R2(또는 로컬 `DATA_DIR`) | `master.webp` 가 있으면 `w800`·`w1200`·`w1600`·`thumb` 는 `npm run job:photos` 로 다시 만든다. 업로드 원본(`original`)은 변환 성공 뒤 지운다 |
| 하객 정적 페이지 `/i/{slug}/` | CDN·정적 호스트 | 있다. DB 의 공개 JSON 에서 프론트 빌드가 다시 만든다(제작자 계약 8.1) |
| 비밀 `INVIFE_LINK_SECRET` | 비밀 관리자 | **없다.** 아래 「비밀」 |

## 무엇이 복구 대상인가

- **DB 복구 지점 목표(RPO)**: 일일 백업이면 최대 하루치를 잃는다. PITR 이면 최악 2분이다(Supabase 문서). 어느 쪽을 쓸지는 비용과 함께 결정한다. 결정 전에는 아래 수동 덤프를 일정으로 돌린다.
- **복구 시간 목표(RTO)**: DB 크기에 비례한다. Supabase 복구는 그동안 프로젝트에 접속할 수 없다. 복구 훈련으로 실제 시간을 한 번 잰다.

## 1. Supabase 백업과 PITR

공식 문서([Database Backups](https://supabase.com/docs/guides/platform/backups), 2026-11-28 확인) 기준이다.

- Pro 이상 프로젝트는 매일 자동 백업한다. 보관은 Pro 7일, Team 14일, Enterprise 30일이다. **무료 플랜은 자동 백업 대상이 아니다.** 문서는 무료 플랜이 `supabase db dump` 로 주기적으로 내려받아 밖에 보관하라고 권한다.
- PITR 은 Pro 이상의 추가 기능이다. 켜면 일일 백업은 더 만들지 않는다. 보관 기간별 가격은 7일 약 $100/월, 14일 약 $200/월, 28일 약 $400/월이다(같은 문서).
- 일일 백업에는 **사용자 정의 역할의 비밀번호가 없다.** 복구한 뒤 `invife_app` 의 비밀번호를 다시 정해야 한다(아래 3절 복구 절차의 4번).
- DB 백업에는 Storage API 객체가 들어 있지 않다. 이 앱은 사진을 Supabase Storage 가 아니라 R2 에 둔다(`supabase/config.toml` 의 `[storage] enabled = false`). 그래서 R2 는 따로 백업해야 한다.
- 프로젝트를 지우면 백업도 모두 지워진다. 프로젝트 삭제 전에 수동 덤프를 받아 둔다.
- 복구하면 현재 DB 가 그 시점으로 **덮어써진다.** 현재 데이터를 보존하려면 새 프로젝트로 복구한다(문서의 「Restore to a new project」).

## 2. 수동 논리 백업(pg_dump)

플랫폼 백업과 별개로, 앱 데이터만 담은 덤프를 일정으로 받아 **다른 곳**(다른 계정·리전의 저장소)에 둔다. 무료 플랜의 유일한 백업이고, 유료 플랜에서도 이전·감사용 사본이다.

필요한 것은 슈퍼유저급 접속(`ADMIN_DATABASE_URL`)이다. 앱 역할(`invife_app`)로는 RLS 때문에 전체를 읽지 못한다.

```bash
STAMP=$(date +%Y%m%d-%H%M)
pg_dump "$ADMIN_DATABASE_URL" -Fc --data-only \
  -t 'public.*' -t 'private.*' -t auth.users \
  -T public.invife_schema_migrations \
  -f "invife-$STAMP.dump"
```

- **스키마는 담지 않는다.** 스키마는 저장소의 `supabase/migrations/` 가 정본이다(데이터만 받는 이유). 복구 대상 DB 에 같은 버전의 마이그레이션이 먼저 적용돼 있어야 한다.
- `auth.users` 는 `invitations.owner_id` 가 참조하므로 함께 받는다. 로그인 연결(`auth.identities`)이 필요하면 `-t auth.identities` 를 더한다(호스팅된 Supabase 에서는 Supabase 백업이 정본이다).
- 덤프에는 **하객 이름, 전화번호, 계좌번호가 들어 있다.** 암호화한 저장소에 두고, 접근을 제한하고, 보관 기간을 정한다. 로그·채팅·이슈에 붙이지 않는다.
- `supabase db dump` 를 써도 된다. 같은 논리 덤프이고 Supabase CLI 로 접속한다.
- 덤프가 읽히는지 정기적으로 `pg_restore -l invife-….dump` 로 목록을 본다.

## 3. 복구 절차(논리 덤프)

아래 순서는 일반 Postgres 에서 실제로 돌려 확인했다(원본 DB 의 데이터를 덤프해 새 DB 에 복구하고 `invitations`·`recipients`·`auth.users`·`private.app_settings` 행 수가 같음을 확인). Supabase 호스팅 DB 로 `pg_restore` 하려면 `--disable-triggers` 에 필요한 권한이 되는지 먼저 새 프로젝트에서 연습한다. 할 수 없으면 Supabase 의 백업·PITR 복구를 쓴다.

```bash
# 1. 새(또는 비운) DB 에 같은 마이그레이션을 적용한다. 슈퍼유저 접속.
ADMIN_DATABASE_URL=<대상> npm run db:migrate        # Supabase CLI 를 쓰면 supabase db push

# 2. 마이그레이션이 넣은 기본 설정 행을 비운다(덤프의 행과 충돌하지 않게).
psql "$ADMIN_DATABASE_URL" -c 'truncate private.app_settings'

# 3. 데이터를 넣는다. 외래 키 순서를 신경 쓰지 않도록 트리거를 끈다(슈퍼유저 필요).
pg_restore -d "$ADMIN_DATABASE_URL" --data-only --disable-triggers --no-owner invife-<STAMP>.dump

# 4. 앱 역할 비밀번호를 다시 정한다(백업에는 비밀번호가 없다). 운영은 비밀 관리자의 값으로.
psql "$ADMIN_DATABASE_URL" -c "alter role invife_app with login password '<비밀 관리자의 값>'"   # 로컬이면 npm run db:local-role

# 5. 만료분을 따라잡는다. 복구는 이미 지운 사진·하객 정보를 되살릴 수 있다.
npm run job:retention:dry-run     # 무엇이 지워질지 먼저 본다
npm run job:retention

# 6. 앱을 띄우고 확인한다. /health/ready 가 200 이어야 한다.
```

복구 뒤 해야 할 일:

- **보관 작업을 다시 돌린다.** 백업 시점 이후에 퍼지된(예식 뒤 `purge_delay_days` 가 지나 삭제된) 사진·명단·응답이 되살아날 수 있다. 위 5 번이 이를 다시 지운다. 이 약속(예식 뒤 삭제)이 백업 때문에 깨지지 않게, 백업 보관 기간을 필요한 최소로 둔다.
- **정적 페이지를 다시 굽는다.** `static_rebuilds` 큐가 백업 시점과 어긋날 수 있다. 프론트 빌드를 한 번 돌리거나(`npm run worker:rebuild -- --once`) 호스팅의 전체 빌드를 트리거한다.
- **사진 변환이 멈춘 장**은 `npm run job:photos` 가 다시 만든다.

## 4. R2 객체 백업

- 키는 `inv/{invitationId}/{photoId}/{original|master.webp|w800.webp|w1200.webp|w1600.webp|thumb.webp}` 다. **`master.webp` 만 있으면 나머지는 다시 만들 수 있다.** 그래서 비용을 줄이려면 `master.webp` 만 백업해도 된다. `original` 은 변환 뒤 지워지므로 대상이 아니다.
- 방법은 업체에 따라 다르다. 공통 원칙만 적는다. (a) 버킷 버전 관리 또는 다른 버킷·계정으로의 주기 복사(S3 호환 도구로 `inv/` 접두사 동기화), (b) 삭제 보호, (c) 접근 키를 읽기 전용으로 분리.
- **삭제 약속과의 충돌**: 보관 작업은 예식 뒤 `purge_delay_days` 가 지나면 `inv/{id}/` 접두사를 지운다. 백업 버킷이 그 파일을 더 오래 들고 있으면 안 된다. 백업 보관 기간을 정하고, 복구한 DB 에 퍼지 표시(`purged_at`)가 있는 초대장의 사진은 복원하지 않는다(5 번의 보관 작업이 접두사를 다시 지운다).
- DB 와 R2 는 서로 다른 시각의 사본일 수 있다. DB 에 사진 행이 있는데 R2 에 파일이 없으면 그 장은 `failed` 로 보이거나 다시 올려야 한다. DB 복구 시점에 가까운 R2 사본을 쓴다.

## 5. 비밀

- **`INVIFE_LINK_SECRET` 은 DB 백업만으로 복구되지 않는다.** 개인·공용 링크 토큰은 이 값으로 다시 계산하고 DB 에는 해시만 있다. 이 값을 잃으면 호스트 화면에서 이미 나눠 준 링크를 다시 보여 줄 수 없다. 비밀 관리자에 두고, 그 사본을 DB 백업과 다른 곳에 보관한다.
- `SUPABASE_JWT_SECRET`, `R2_*`, `STATIC_REBUILD_TOKEN`, 웹훅 URL 도 같은 비밀 관리자에서 복구한다. 덤프에는 들어 있지 않다.

## 6. 복구 훈련 체크리스트

분기마다, 그리고 출시 전에 한 번 한다. 운영 DB 가 아니라 **새 프로젝트·새 DB** 로 한다.

- [ ] 가장 최근 백업(플랫폼 또는 수동 덤프)을 받는다. 파일 크기·시각을 기록한다.
- [ ] 새 DB 를 만들고 마이그레이션을 적용한다(3-1).
- [ ] 복구한다(3-2~3-4). 걸린 시간을 기록한다(RTO).
- [ ] 행 수를 원본과 비교한다: `invitations`, `recipients`, `rsvp_responses`, `invitation_photos`, `auth.users`.
- [ ] 백업 시점과 복구 시점 사이에 만든 데이터가 없는 것을 확인한다(RPO).
- [ ] `invife_app` 로 로그인되는지, `/health/ready` 가 200 인지 확인한다.
- [ ] `npm run job:retention:dry-run` 이 기대한 만큼만 지우는지 본다.
- [ ] 발행된 초대장 하나의 `GET /v1/invitations/{slug}` 와 `POST /functions/v1/rsvp-context` 가 응답하는지 본다. 개인 링크(복구된 `INVIFE_LINK_SECRET` 으로 만든 토큰)가 같은 사람을 가리키는지 본다.
- [ ] R2 에서 사진 한 장을 골라 `w800.webp` 가 열리는지, 지운 뒤 `npm run job:photos` 로 다시 만들어지는지 본다.
- [ ] 훈련용 DB·덤프를 지운다(덤프에는 개인정보가 있다).
- [ ] 걸린 시간, 막힌 곳, 고친 문서를 이 파일에 반영한다.
