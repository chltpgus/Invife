import { randomUUID } from 'node:crypto';
import { afterAll, beforeEach, describe, expect, test } from 'vitest';
import { createApp } from '../src/app';
import { loadConfig } from '../src/config';
import { clientIp } from '../src/http';
import { createStorage } from '../src/photos/storage';
import { accessToken, adminPool, appPool, insertUser, nestClient, readJson, resetDatabase, testConfig } from './helpers';

const admin = adminPool();
const pool = appPool();

beforeEach(() => resetDatabase(admin));
afterAll(async () => {
  await admin.end();
  await pool.end();
});

async function appWith(overrides: Parameters<typeof testConfig>[0] = {}, lines: string[] = []) {
  const config = testConfig(overrides);
  const nest = await createApp({ pool, config, storage: createStorage(config), log: (line) => lines.push(line) });
  return { nest, client: nestClient(nest), lines };
}

describe('요청 로그', () => {
  test('JSON 한 줄에 템플릿·상태·지연·요청 id·사용자 해시만 남고 민감한 값은 하나도 없다', async () => {
    const { nest, client, lines } = await appWith({ requestLog: true });
    try {
      const user = randomUUID();
      await insertUser(admin, user, false, 'secret.host@example.com');
      const token = await accessToken(user);
      const rsvpToken = 'rsvp-token-SECRET-abcdef123456';
      const body = JSON.stringify({ slug: 'missing0001', token: rsvpToken, name: '김비밀', phone: '010-9999-8888', account: '110-123-456789' });

      await client.request('/functions/v1/rsvp-context?token=querysecret', { method: 'POST', headers: { 'content-type': 'application/json' }, body });
      await client.request('/v1/invitations/slugsecret01?x=1');
      await client.request('/i/slugsecret01/s/path-token-SECRET-123456');
      await client.request('/v1/editor/session', { headers: { authorization: `Bearer ${token}` } });
      await client.request('/v1/editor/session', { headers: { authorization: 'Bearer not-a-real-jwt-SECRET' } });
      await client.request('/v1/editor/uploads/upload-token-SECRET-123456', { method: 'PUT', body: Buffer.from('x'), headers: { 'content-type': 'image/png' } });
      const withId = await client.request('/health', { headers: { 'x-request-id': 'client-req-0001' } });
      const badId = await client.request('/health', { headers: { 'x-request-id': 'bad id "with" spaces' } });

      expect(withId.headers.get('x-request-id')).toBe('client-req-0001');
      expect(badId.headers.get('x-request-id')).toMatch(/^[0-9a-f-]{36}$/);

      const parsed = lines.map((line) => JSON.parse(line) as Record<string, unknown>);
      expect(parsed).toHaveLength(8);
      for (const entry of parsed) {
        expect(Object.keys(entry).sort()).toEqual(['latencyMs', 'level', 'method', 'msg', 'requestId', 'route', 'status', 'ts', 'user']);
        expect(typeof entry.latencyMs).toBe('number');
        expect(entry.requestId).toMatch(/^[A-Za-z0-9._-]{8,64}$/);
      }
      expect(parsed.map((entry) => [entry.method, entry.route, entry.status])).toEqual([
        ['POST', '/functions/v1/rsvp-context', 404],
        ['GET', '/v1/invitations/:slug', 404],
        ['GET', '(unmatched)', 404],
        ['GET', '/v1/editor/session', 200],
        ['GET', '/v1/editor/session', 401],
        ['PUT', '/v1/editor/uploads/:token', 404],
        ['GET', '/health', 200],
        ['GET', '/health', 200],
      ]);
      expect(parsed[3]?.user).toMatch(/^[0-9a-f]{12}$/);
      expect(parsed[0]?.user).toBeNull();
      expect(parsed[4]?.user).toBeNull();
      expect(parsed[6]?.requestId).toBe('client-req-0001');

      const all = lines.join('\n');
      for (const secret of [
        token, 'Bearer', 'not-a-real-jwt-SECRET', rsvpToken, '김비밀', '010-9999-8888', '110-123-456789', 'querysecret',
        'slugsecret01', 'path-token-SECRET', 'upload-token-SECRET', user, 'secret.host@example.com', '/v1/invitations/slug',
      ]) {
        expect(all, secret).not.toContain(secret);
      }
    } finally {
      await nest.close();
    }
  });

  test('REQUEST_LOG=false 면 줄을 남기지 않지만 요청 id 헤더는 준다', async () => {
    const { nest, client, lines } = await appWith({ requestLog: false });
    try {
      const response = await client.request('/health');
      expect(response.headers.get('x-request-id')).toBeTruthy();
      expect(lines).toHaveLength(0);
    } finally {
      await nest.close();
    }
  });
});

describe('TRUST_PROXY_HOPS', () => {
  test('clientIp: 0 이면 헤더를 무시하고, N 이면 오른쪽에서 N 번째를 쓴다', () => {
    const request = (xff: string | undefined, remote = '::ffff:10.0.0.1') => ({
      headers: xff === undefined ? {} : { 'x-forwarded-for': xff },
      socket: { remoteAddress: remote },
    });
    expect(clientIp(request('1.1.1.1'), 0)).toBe('10.0.0.1');
    expect(clientIp(request('1.1.1.1, 2.2.2.2'), 0)).toBe('10.0.0.1');
    expect(clientIp(request('spoofed, 9.9.9.9, 203.0.113.7'), 1)).toBe('203.0.113.7');
    expect(clientIp(request('9.9.9.9, 198.51.100.4, 203.0.113.7'), 2)).toBe('198.51.100.4');
    expect(clientIp(request('9.9.9.9, 203.0.113.7'), 2)).toBe('9.9.9.9');
    expect(clientIp(request('203.0.113.7'), 3)).toBe('10.0.0.1'); // 항목이 모자라면 소켓 주소
    expect(clientIp(request(undefined), 1)).toBe('10.0.0.1');
    expect(clientIp(request('not-an-ip'), 1)).toBe('10.0.0.1');
    expect(clientIp(request('2001:DB8::1'), 1)).toBe('2001:db8::1');
    expect(clientIp(request('[2001:db8::2]:443'), 1)).toBe('2001:db8::2');
    expect(clientIp(request('::ffff:192.0.2.5'), 1)).toBe('192.0.2.5');
    expect(clientIp({ headers: {} }, 0)).toBe('0.0.0.0');
  });

  test('설정은 0–10 의 정수만 받고 나머지는 0', () => {
    const base = { DATABASE_URL: 'x', INVIFE_LINK_SECRET: 'l', SUPABASE_JWT_SECRET: 's' };
    expect(loadConfig({ ...base }).trustProxyHops).toBe(0);
    expect(loadConfig({ ...base, TRUST_PROXY_HOPS: '1' }).trustProxyHops).toBe(1);
    expect(loadConfig({ ...base, TRUST_PROXY_HOPS: '2' }).trustProxyHops).toBe(2);
    for (const bad of ['', '-1', '1.5', 'abc', '11', '0']) expect(loadConfig({ ...base, TRUST_PROXY_HOPS: bad }).trustProxyHops).toBe(0);
  });

  const context = (client: ReturnType<typeof nestClient>, xff?: string) =>
    client.request('/functions/v1/rsvp-context', {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...(xff ? { 'x-forwarded-for': xff } : {}) },
      body: JSON.stringify({ slug: 'missing0001' }),
    });

  test('기본값(0)에서는 X-Forwarded-For 를 바꿔도 하객 rsvp-context 제한을 피하지 못한다', async () => {
    const { nest, client } = await appWith({ limits: { ...testConfig().limits, contextPerMinute: 2 } });
    try {
      expect((await context(client, '203.0.113.1')).status).toBe(404);
      expect((await context(client, '203.0.113.2')).status).toBe(404);
      const limited = await readJson(await context(client, '203.0.113.3'));
      expect(limited.status).toBe(429);
      expect(limited.body).toMatchObject({ error: { code: 'rate_limited' } });
    } finally {
      await nest.close();
    }
  });

  test('hops=1 이면 프록시가 붙인 마지막 항목으로 나누고, 앞쪽 위조 항목은 무시한다', async () => {
    const { nest, client } = await appWith({ trustProxyHops: 1, limits: { ...testConfig().limits, contextPerMinute: 2 } });
    try {
      // 같은 실제 클라이언트(203.0.113.9)가 앞에 가짜 주소를 바꿔 붙여도 같은 칸이다.
      expect((await context(client, 'fake-1, 203.0.113.9')).status).toBe(404);
      expect((await context(client, '198.51.100.7, 203.0.113.9')).status).toBe(404);
      expect((await context(client, '192.0.2.99, 203.0.113.9')).status).toBe(429);
      // 다른 실제 클라이언트는 따로 센다.
      expect((await context(client, '192.0.2.99, 203.0.113.10')).status).toBe(404);
    } finally {
      await nest.close();
    }
  });

  test('초안 IP 제한(draft:ip)과 공용 RSVP 제출 IP 제한도 같은 규칙을 쓴다', async () => {
    const limits = { ...testConfig().limits, draftsPerIpHour: 2 };
    const { nest, client } = await appWith({ limits });
    try {
      const create = async (xff: string) => {
        const user = randomUUID();
        await insertUser(admin, user, true);
        return client.request('/v1/editor/invitations', {
          method: 'POST',
          headers: { authorization: `Bearer ${await accessToken(user, { anonymous: true })}`, 'content-type': 'application/json', 'x-forwarded-for': xff },
          body: '{}',
        });
      };
      expect((await create('203.0.113.1')).status).toBe(201);
      expect((await create('203.0.113.2')).status).toBe(201);
      expect((await create('203.0.113.3')).status).toBe(429);
    } finally {
      await nest.close();
    }
    await resetDatabase(admin);
    const trusted = await appWith({ trustProxyHops: 1, limits });
    try {
      const create = async (xff: string) => {
        const user = randomUUID();
        await insertUser(admin, user, true);
        return trusted.client.request('/v1/editor/invitations', {
          method: 'POST',
          headers: { authorization: `Bearer ${await accessToken(user, { anonymous: true })}`, 'content-type': 'application/json', 'x-forwarded-for': xff },
          body: '{}',
        });
      };
      expect((await create('a, 203.0.113.1')).status).toBe(201);
      expect((await create('b, 203.0.113.1')).status).toBe(201);
      expect((await create('c, 203.0.113.1')).status).toBe(429);
      expect((await create('c, 203.0.113.2')).status).toBe(201);
    } finally {
      await trusted.nest.close();
    }
  });
});

describe('보안 기본값', () => {
  test('편집 라우트는 토큰이 필요하고, 어드민 라우트는 일반 사용자에게 403', async () => {
    const { nest, client } = await appWith();
    try {
      expect((await client.request('/v1/editor/invitations')).status).toBe(401);
      const user = randomUUID();
      await insertUser(admin, user, false);
      const denied = await readJson(await client.request('/v1/editor/admin/usage', { headers: { authorization: `Bearer ${await accessToken(user)}` } }));
      expect(denied.status).toBe(403);
      expect(denied.body).toMatchObject({ error: { code: 'forbidden' } });
      const response = await client.request('/health');
      expect(response.headers.get('x-content-type-options')).toBe('nosniff');
      expect(response.headers.get('content-security-policy')).toContain("default-src 'none'");
    } finally {
      await nest.close();
    }
  });
});
