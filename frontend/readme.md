# 하객 페이지

Next.js App Router. 시작은 `/`, 테마 선택은 `/new`, 편집은 `/edit/[id]`, 하객 초대장은 `/i/*` 다. 하객 데이터는 `src/data` 의 `GuestDataSource` 뒤의 샘플 JSON 이고, `NEXT_PUBLIC_DATA_SOURCE=api` 로 바꾸면 같은 인터페이스가 API 를 본다.

```bash
npm install
npm test
npm run typecheck
npm run lint
npm run build
npm run dev
```

환경 변수는 `.env.example`. 키가 없어도 페이지는 뜨고, 지도·공유·Turnstile 만 스펙의 폴백으로 내려간다.

빌드는 초대장마다 `/i/{slug}/` 하나만 만든다. `/g/` 와 `/s/` 는 그 파일로 rewrite 한다. `next dev` 는 `next.config.ts`, Cloudflare Pages 는 `public/_redirects` 와 `public/_headers`, Vercel 은 `vercel.json` 을 본다. 리라이트와 Referrer-Policy·CSP 는 두 호스트가 같다. 자세한 표는 `docs/api/guest-data-contract.md`. 동적 청크 폴더의 대괄호는 빌드 뒤에 빼서, 그 경로를 거절하는 호스트에서도 클릭이 붙게 한다.

API는 `src/api/createInstance.ts` 로 만든 `src/api/clientInstance.ts` 와 `src/domain/<도메인>/query.ts` 훅이다. 화면은 그 훅만 부른다. 색·글자·간격·모서리는 `docs/design/tokens.json` 을 Tailwind 설정에 연결했다.

폰트는 `public/fonts` 에 둔다. KS X 1001 한글과 라틴, 그리고 `故`(U+6545) 만 넣었다. 라이선스는 `public/fonts/OFL.txt`.

## 로컬에서 돌리기

`.env.example` 을 `.env.local` 로 복사해서 고친다. `npm run dev` 는 http://localhost:3000 이다.

### fixture 모드 (기본)

`NEXT_PUBLIC_DATA_SOURCE` 를 비우거나 `fixture` 로 둔다. 하객 화면은 `src/data` 의 샘플 JSON 을, 편집·RSVP 는 브라우저 저장소의 목 클라이언트를 쓴다. 백엔드 없이 뜬다.

### api 모드 (로컬 백엔드)

백엔드를 `backend/readme.md` 「로컬에서 돌리기」대로 띄운 뒤(기본 http://localhost:8787, `CORS_ORIGINS=http://localhost:3000`) 이렇게 둔다.

```bash
NEXT_PUBLIC_DATA_SOURCE=api
NEXT_PUBLIC_API_BASE_URL=http://localhost:8787
NEXT_PUBLIC_R2_BASE_URL=http://localhost:8787
NEXT_PUBLIC_SUPABASE_URL=http://127.0.0.1:54321   # 비회원 초안의 익명 로그인
NEXT_PUBLIC_SUPABASE_ANON_KEY=                    # npx supabase status 의 anon key
```

사진 `src` 는 R2 상대 키(`inv/{invitationId}/{photoId}/w1600.webp`)이고 `NEXT_PUBLIC_R2_BASE_URL` 뒤에 붙는다. R2 가 없는 로컬에서는 백엔드가 `GET /inv/{invitationId}/{photoId}/{file}` 로 `w800.webp`·`w1200.webp`·`w1600.webp`·`thumb.webp` 만 준다. 그래서 R2 베이스를 API 주소와 같게 둔다. api 모드의 `npm run build` 는 `GET /v1/invitations` 의 slug 마다 `/i/{slug}/` 와 OG 이미지를 만드니 백엔드가 떠 있어야 한다. 발행할 때마다 다시 굽는 일은 백엔드의 `npm run worker:rebuild`(`backend/readme.md` 「6. 정적 재생성 워커」)가 이 폴더에서 `npm run build` 를 돌려서 한다.

### 공통

- `NEXT_PUBLIC_SITE_URL`: 공유 링크·OG 이미지·`metadataBase` 의 절대 URL 앞부분. 비우면 빌드와 서버 렌더는 `http://localhost:3000` 을, 브라우저는 지금 연 주소를 쓴다. 운영 빌드에는 꼭 공개 주소를 넣는다.
- `NEXT_PUBLIC_TURNSTILE_SITE_KEY`: 비우면 위젯도 토큰도 없다. 로컬에서 CAPTCHA 를 켜려면 테스트 키 `1x00000000000000000000AA`.
