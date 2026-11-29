# 공통 코드

유틸, 상수, 문구, 타입, 컴포넌트를 새로 만들기 전에 이 목록과 아래 검색을 먼저 본다. 새로 공유 코드를 추가하면 이 표에 한 줄을 넣는다.

```bash
rg -n "PHOTO_LIMIT|COMPANION_MAX|themeChoices|formatLongDate|HttpError" frontend/src backend/src
```

## 프론트

| 위치 | 내용 |
|---|---|
| `frontend/src/api/createInstance.ts`, `clientInstance.ts` | HTTP 클라이언트. `axios`는 여기서만 가져온다 |
| `frontend/src/api/instance/utils.ts` | 쿼리 문자열, 경로 파라미터, `Retry-After` |
| `frontend/src/api/auth.ts` | 에디터 요청에 쓰는 세션 토큰, `signInAnonymous(captchaToken?)`(Turnstile 토큰을 실은 Supabase 익명 로그인) |
| `frontend/src/domain/<도메인>/{api.type,queryKey,query}.ts` | 도메인 타입, 쿼리 키, `useXxx` 훅 |
| `frontend/src/domain/types.ts` | 초대장·하객·RSVP 공유 타입 |
| `frontend/src/domain/editor/index.ts` | `PHOTO_LIMIT`(10), `PHOTO_MAX_BYTES`, `GREETING_MAX`, `NAME_MAX`, 자동 저장 간격, 초점·크롭 기본값 |
| `frontend/src/domain/rsvp/index.ts` | `COMPANION_MIN`/`COMPANION_MAX`(0–10), 이름 검증, 응답 문구 |
| `frontend/src/domain/dates.ts` | KST 마감·종료, `formatKoreanTime`, `formatLongDate`, `formatCoverWhen` 등 날짜 형식 |
| `frontend/src/domain/links.ts` | 하객 경로 만들기·파싱 |
| `frontend/src/domain/visibility.ts` | 섹션 노출, 혼주 표기, 연락처·계좌 나눔 |
| `frontend/src/editor/themes.ts` | 테마 3종, 샘플 초대장, 인사말 예시, 은행 목록 |
| `frontend/src/content/copy.ts` | 하객 화면 영문 키커. 그 외 사용자 문구는 한국어 |
| `frontend/src/content/legal.ts` | 약관·개인정보처리방침 제목과 본문, 로그인 동의 안내 문구 |
| `frontend/src/maps/deeplinks.ts` | 지도 앱 딥링크 |
| `frontend/src/components/{atoms,molecules,organisms}/` | 공유 컴포넌트. 새 UI는 여기 기존 폴더를 먼저 찾는다 |
| `frontend/src/domain/session/query.ts` | `useEditorSession`, `useSignInAnonymous`, 카카오 로그인·연결, 초안 옮기기 훅 |
| `frontend/src/components/molecules/Turnstile` | Turnstile 위젯. 스크립트를 받아 그리고 `onToken` 으로 단회용 토큰을 준다 |
| `frontend/src/components/molecules/PostcodeSearch` | 카카오 우편번호 주소 검색. 열 때만 스크립트를 받고, 고른 도로명(없으면 지번)을 `onSelect` 로 준다 |
| `frontend/src/components/molecules/LegalNotice`, `organisms/LegalScreen` | 로그인 동의 안내 한 줄, 약관·개인정보처리방침 화면 |
| `frontend/src/components/molecules/editorForm/shared.tsx` | 에디터 폼 공통 조각 |

## 백엔드

| 위치 | 내용 |
|---|---|
| `backend/src/shared/` | Auth 가드, ETag 인터셉터, HTTP 예외 필터, 요청 로그(`request-log.ts`), 런타임 |
| `backend/src/http.ts` | `HttpError`, DB 오류를 계약 `error.code`로 변환, `clientIp()`(`TRUST_PROXY_HOPS`) |
| `backend/src/limits.ts` | 속도 제한, 지출 상한 |
| `backend/src/config.ts` | 환경 변수 |
| `backend/src/db.ts` | 데이터베이스 접속 |
| `backend/src/turnstile.ts` | Turnstile 검증 |
| `backend/src/domain/text.ts` | 이름 정규화, 날짜·시간·전화·계좌 검증, ISO |
| `backend/src/domain/tokens.ts` | 링크 토큰·해시 |
| `backend/src/domain/public-invitation.ts` | 공개 초대장 도메인 |

한도와 오류 코드의 기준 값은 `docs/api/` 계약에도 있다. 숫자를 바꿀 때는 계약과 이 상수와 화면 문구를 함께 맞춘다.
