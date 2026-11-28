// 수동 보안 점검. CI 에서 돌리지 않는다. 떠 있는 서버 하나에 HTTP 로만 묻는다(의존성 없음).
//
//   npm run security:check -- --base http://localhost:8787
//   CHECK_USER_TOKEN=<일반 사용자 access token> npm run security:check -- --base https://staging.example
//
// 확인하는 것: 보안 헤더(nosniff·CSP·Referrer-Policy·X-Powered-By 없음), 없는 경로 404 not_found, 편집 라우트 토큰 필요(401),
// 어드민 라우트가 일반 사용자에게 403(CHECK_USER_TOKEN 이 있을 때), 재생성 큐가 토큰 없이 닫혀 있음, 낯선 Origin 에 CORS 허용 안 함,
// X-Forwarded-For 를 바꿔 속도 제한을 피할 수 없음(TRUST_PROXY_HOPS=0 인 서버를 프록시 없이 직접 칠 때).
// XFF 점검은 이 IP 의 rsvp-context 분당 한도를 쓴다. 끝난 뒤 1분 기다린다. 서버 한도를 올려 둔 경우 --context-limit 를 맞추거나 --skip-xff.
// 실패가 하나라도 있으면 종료 코드 1.

function argOf(name: string): string | undefined {
  const index = process.argv.indexOf(`--${name}`);
  return index >= 0 ? process.argv[index + 1] : undefined;
}
const flag = (name: string) => process.argv.includes(`--${name}`);

const base = (argOf('base') ?? process.env.CHECK_BASE_URL ?? 'http://localhost:8787').replace(/\/$/, '');
const userToken = process.env.CHECK_USER_TOKEN ?? '';
const contextLimit = Number(argOf('context-limit') ?? 60);

let failures = 0;
function report(ok: boolean | 'skip', name: string, detail = ''): void {
  if (ok === 'skip') console.log(`- 건너뜀  ${name}${detail ? ` (${detail})` : ''}`);
  else if (ok) console.log(`✓ 통과    ${name}`);
  else {
    failures += 1;
    console.log(`✗ 실패    ${name}${detail ? ` — ${detail}` : ''}`);
  }
}

async function call(path: string, init: RequestInit = {}): Promise<{ status: number; headers: Headers; body: unknown }> {
  const response = await fetch(`${base}${path}`, init);
  const text = await response.text();
  let body: unknown = text;
  try {
    body = JSON.parse(text);
  } catch {
    /* JSON 이 아님 */
  }
  return { status: response.status, headers: response.headers, body };
}
const code = (body: unknown): string | undefined => (body as { error?: { code?: string } })?.error?.code;

console.log(`대상 ${base}\n`);

const health = await call('/health');
report(health.status === 200, 'GET /health 200');
report(health.headers.get('x-content-type-options') === 'nosniff', 'X-Content-Type-Options: nosniff');
report(health.headers.get('referrer-policy') === 'no-referrer', 'Referrer-Policy: no-referrer');
report((health.headers.get('content-security-policy') ?? '').includes("default-src 'none'"), "CSP default-src 'none'");
report((health.headers.get('content-security-policy') ?? '').includes("frame-ancestors 'none'"), "CSP frame-ancestors 'none'");
report(!health.headers.has('x-powered-by'), 'X-Powered-By 없음');
report(Boolean(health.headers.get('x-request-id')), 'X-Request-Id 응답 헤더');

const unknown = await call('/no-such-route');
report(unknown.status === 404 && code(unknown.body) === 'not_found', '없는 경로는 404 not_found', `status=${unknown.status} code=${String(code(unknown.body))}`);
const wrongMethod = await call('/health', { method: 'DELETE' });
report(wrongMethod.status === 404, '허용하지 않는 메서드는 404', `status=${wrongMethod.status}`);

for (const path of ['/v1/editor/session', '/v1/editor/invitations', '/v1/editor/admin/usage', '/v1/editor/notices']) {
  const result = await call(path);
  report(result.status === 401 && code(result.body) === 'unauthorized', `토큰 없이 ${path} 는 401`, `status=${result.status}`);
}
const forged = await call('/v1/editor/session', { headers: { authorization: 'Bearer not.a.jwt' } });
report(forged.status === 401, '엉터리 Bearer 는 401', `status=${forged.status}`);

if (userToken) {
  const admin = await call('/v1/editor/admin/usage', { headers: { authorization: `Bearer ${userToken}` } });
  report(admin.status === 403 && code(admin.body) === 'forbidden', '일반 사용자의 어드민 라우트는 403', `status=${admin.status}`);
} else {
  report('skip', '일반 사용자의 어드민 라우트 403', 'CHECK_USER_TOKEN 없음');
}

const queue = await call('/v1/rebuilds');
report([401, 404].includes(queue.status), '재생성 큐는 토큰 없이 닫혀 있음(401 또는 404)', `status=${queue.status}`);
const queueWrong = await call('/v1/rebuilds', { headers: { authorization: 'Bearer wrong-token' } });
report([401, 404].includes(queueWrong.status), '재생성 큐는 틀린 토큰도 거절', `status=${queueWrong.status}`);

const publicList = await call('/v1/invitations');
report(publicList.status === 200 && Array.isArray(publicList.body), '공개 목록은 토큰 없이 200');

const cors = await call('/health', { headers: { origin: 'https://evil.example' } });
report(cors.headers.get('access-control-allow-origin') !== 'https://evil.example', '낯선 Origin 을 CORS 로 허용하지 않음', `allow-origin=${cors.headers.get('access-control-allow-origin')}`);

if (flag('skip-xff')) {
  report('skip', 'X-Forwarded-For 위조로 속도 제한 우회 불가', '--skip-xff');
} else {
  let limitedAt = 0;
  for (let i = 1; i <= contextLimit + 10; i += 1) {
    const result = await call('/functions/v1/rsvp-context', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-forwarded-for': `203.0.113.${(i % 250) + 1}, 198.51.100.${(i % 250) + 1}` },
      body: JSON.stringify({ slug: 'securitychk0' }),
    });
    if (result.status === 429) {
      limitedAt = i;
      break;
    }
  }
  report(
    limitedAt > 0,
    `XFF 를 매번 바꿔도 ${contextLimit + 10}번 안에 429`,
    limitedAt === 0 ? '429 가 없다: TRUST_PROXY_HOPS 가 0 이 아니거나 서버 한도가 더 높다(--context-limit 확인)' : '',
  );
}

console.log(failures === 0 ? '\n모두 통과' : `\n실패 ${failures}건`);
process.exitCode = failures === 0 ? 0 : 1;

export {};
