# 프론트 에이전트

루트 [AGENTS.md](../AGENTS.md)와 [docs/common-catalog.md](../docs/common-catalog.md)를 먼저 본다. 이 파일은 `frontend/`만 다룬다.

## 구조

- HTTP 클라이언트는 `src/api/createInstance.ts`로 만들고, 앱은 `src/api/clientInstance.ts` 하나만 쓴다. `axios`는 `createInstance.ts`에서만 가져온다.
- 도메인마다 `src/domain/<도메인>/api.type.ts`, `queryKey.ts`, `query.ts`를 둔다. `queryKey.ts`는 `all`과 `as const`를 쓰는 키 팩토리다.
- `query.ts`에서 `useQuery`와 `useMutation`을 직접 호출하는 `useXxx` 훅을 만든다. 래퍼 훅은 쓰지 않는다.
- 화면은 그 훅만 부른다. 컴포넌트에서 `fetch`, `axios`, `useQuery`, `useMutation`을 쓰지 않는다. `useEffect`로 서버 데이터를 가져오지 않는다.
- 컴포넌트는 `src/components/atoms|molecules|organisms/<파스칼이름>/index.tsx`에 두고 default export 한다. 아이콘은 `atoms/svg/<파스칼이름>/index.tsx`다. 조각은 atoms, 한 구역은 molecules, 한 화면은 organisms다.
- 스타일은 Tailwind다. 색·글자·간격·모서리는 `docs/design/tokens.json`을 따른다. 인라인 `style`은 사진의 `objectFit`, `objectPosition`, `backgroundImage`, CSS 변수(`--*`)만 허용한다.

이 규칙은 `frontend/eslint`의 invife 린트와 `npm run check:boundaries`가 강제한다. 새 우회 경로를 만들지 않는다.

`src/editor/`, `src/rsvp/`, `src/data/`의 기존 클라이언트는 아직 있다. 새 화면은 도메인 훅을 쓰고, 이 폴더에 비슷한 클라이언트를 새로 늘리지 않는다.

프론트와 백엔드는 서로 import하지 않는다. 값은 `docs/api` 계약과 HTTP로만 맞춘다.

## 문구와 한도

사용자가 보는 문구는 한국어가 기준이다. 영문 키커는 `src/content/copy.ts`만 예외다. 사진 한도, 동행 인원, 테마, 날짜 형식은 카탈로그의 상수를 쓰고 숫자를 화면에 하드코딩하지 않는다.

## 검사

`frontend/`에서 push 전에 실행한다.

```bash
npm run lint
npm run typecheck
npm test
npm run check:boundaries
npm run build
npm run check:export
```
