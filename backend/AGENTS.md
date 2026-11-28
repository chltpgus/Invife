# 백엔드 에이전트

루트 [AGENTS.md](../AGENTS.md)와 [docs/common-catalog.md](../docs/common-catalog.md)를 먼저 본다. 이 파일은 `backend/`만 다룬다.

프론트는 import하지 않는다. 값은 `docs/api` 계약과 HTTP로만 맞춘다. 경로 베이스는 프론트가 이미 쓰는 것을 바꾸지 않는다.

## 구조

NestJS 장기 실행 서버다. 새 API는 아래 모듈 경계 안에 controller/service로 넣는다.

- `src/app.module.ts`, `src/app.ts`: 루트, CORS, 전역 guard/interceptor/filter
- `src/guest/`: 하객 `rsvp-context`·RSVP
- `src/editor/`: 세션, 초대장, 자동 저장, 발행, 설정, 명단, 정적 재생성 큐
- `src/photos/`: 업로드, 변환, 사진 상태
- `src/public-invitations/`: 인증 없는 공개 목록·상세
- `src/shared/`: Supabase JWT 가드, ETag 인터셉터, HTTP 예외 필터, 런타임
- 오류는 `src/http.ts`의 `HttpError`로 던지고, 계약의 `error.code` 형태를 유지한다. 새 오류 응답 형식을 만들지 않는다.

공통 인증·ETag·예외 처리·속도 제한은 `src/shared/`, `src/limits.ts`, `src/http.ts`를 재사용한다. 모듈 안에 같은 가드나 필터를 다시 만들지 않는다.

API를 바꾸면 `docs/api/editor-api-contract.md` 또는 `docs/api/guest-data-contract.md`를 같이 고친다.

## 비밀과 로그

시크릿은 `.env`에만 두고 `.env.example`과 [readme.md](./readme.md)에 이름과 역할을 적는다. 토큰·시크릿·하객 이름은 로그에 남기지 않는다. 오류 응답은 `error.code`만 내려 준다.

## 검사

`backend/`에서 push 전에 실행한다.

```bash
npm run typecheck
npm test
npm run build
```

`npm test`는 로컬 Postgres가 필요하다. 방법은 [readme.md](./readme.md)를 따른다.
