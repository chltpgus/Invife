# 에이전트

화면 이름은 [docs/feature-map.md](docs/feature-map.md)를 쓴다.
공통 코드는 [docs/common-catalog.md](docs/common-catalog.md)를 먼저 본다.
프론트 규칙은 [frontend/AGENTS.md](frontend/AGENTS.md), 백엔드는 [backend/AGENTS.md](backend/AGENTS.md)다.

고친 일은 문장으로 쌓지 말고 린트, 타입, 테스트, CI로 남긴다. PR에는 바뀐 화면의 스크린샷과 테스트·CI 결과를 붙인다.

## PR

새 PR은 최신 master에서 딴다. 아직 합쳐지지 않은 PR에 의존할 때만 그 브랜치 위에 쌓고, 그 PR이 합쳐지면 master에 리베이스한 뒤 베이스를 master로 바꾼다.

봇마다 열린 PR은 하나만 둔다. push하거나 리뷰를 요청하기 전에 master에 리베이스해 충돌이 없게 한다.

프론트 변경은 `frontend/`만 고친다. 백엔드 변경은 `backend/`만 고친다. 공유 파일(docs·API 계약, CI, AGENTS.md)은 작은 PR로 따로 연다.

## 일관성

코드를 쓰기 전에 같은 도메인·계층의 이웃 코드를 읽고, 이름·파일 배치·API/쿼리 훅·오류 처리·Tailwind·NestJS 모듈 구조를 그대로 따른다.

새 라이브러리나 패턴을 도입하려면 같은 PR의 커밋 메시지나 문서에 이유를 남긴다. 확신이 없으면 가장 가까운 기존 예를 복사한다.

## 재사용

유틸, 헬퍼, 상수, 정적 데이터(테마, 라벨, 문구, 사진 10장·동행 10명 같은 한도, 날짜 형식), 타입, 컴포넌트를 새로 만들기 전에 이미 있는 공통 코드를 찾는다. 목록은 [docs/common-catalog.md](docs/common-catalog.md)다.

```bash
rg -n "PHOTO_LIMIT|COMPANION_MAX|themeChoices|formatLongDate" frontend/src backend/src
```

비슷한 것이 있으면 재사용하거나 확장한다. 새로 공유해야 하면 지정된 위치에 두고 카탈로그에 한 줄을 추가한다. 복사해서 중복하지 않는다.

## 규칙 추가

반복되는 실수, 모호함, 찾아내야만 알 수 있었던 규칙은 자발적으로 추가한다. 관련 변경이면 같은 PR에 작은 절로 넣고, 아니면 PR 규칙대로 문서만 담은 작은 PR로 연다.

한 줄 이유와 날짜(`YYYY-MM-DD`)를 붙인다. 글로만 남기지 말고, 가능하면 린트·타입·테스트·CI로 강제한다.

- 2026-11-28: 일관성·재사용·규칙 추가와 계약·검사·비밀 규칙을 넣었다. 같은 실수를 반복하지 않고 공통 코드를 먼저 찾기 위해서다.

## 문서와 계약

API 요청·응답·오류 코드를 바꾸면 `docs/api/` 계약을 같은 PR에서 맞춘다. 공유 파일이라 같이 넣기 어려우면 문서만 담은 작은 PR을 연다. 코드와 계약이 어긋나게 두지 않는다.

화면이 생기거나 없어지거나 경로·범위가 바뀌면 [docs/feature-map.md](docs/feature-map.md)를 같은 PR에서 고친다.

## 검사

push 전에 로컬에서 CI와 같은 검사를 돌린다. 프론트는 `frontend/`에서 `lint`, `typecheck`, `test`, `check:boundaries`, `build`, `check:export`. 백엔드는 `backend/`에서 `typecheck`, `test`, `build`. 명령은 각 `package.json`과 `.github/workflows/ci.yml`을 따른다.

## 비밀

시크릿·토큰·개인키를 코드와 커밋에 넣지 않는다. 새 환경 변수는 해당 패키지의 `.env.example`과 readme에 이름과 역할을 적는다. 로그에 토큰·시크릿·하객 이름을 남기지 않는다.

## 문구와 생성물

사용자가 보는 문구는 한국어가 기준이다. 이미 있는 문구와 한도 상수를 재사용하고, 숫자를 화면에 하드코딩하지 않는다.

`.next/`, `out/`, `backend/dist/`, `node_modules/`와 생성된 산출물은 직접 고치지 않는다. 바꾸려면 생성 스크립트를 고친다.
