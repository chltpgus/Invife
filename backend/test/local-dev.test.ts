import { randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, readdir, rm, writeFile } from 'node:fs/promises';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { type KeyLike, SignJWT, exportJWK, generateKeyPair } from 'jose';
import pg from 'pg';
import { afterAll, beforeEach, describe, expect, test } from 'vitest';
import { createApp } from '../src/app';
import { createTokenVerifier } from '../src/auth/jwt';
import { loadConfig } from '../src/config';
import { createStorage } from '../src/photos/storage';
import { buildEnv, pageDir, processBatch, workerOptionsFromEnv } from '../src/rebuild/worker';
import { isLocalDatabaseUrl, supabaseVersion } from '../src/scripts/local-db';
import { JWT_SECRET, adminPool, appPool, insertUser, nestClient, readJson, resetDatabase, testConfig } from './helpers';

const admin = adminPool();
const pool = appPool();
const dataDir = await mkdtemp(path.join(tmpdir(), 'invife-media-'));
const config = testConfig({ rebuildToken: 'rebuild-local-token', dataDir });
const es = await generateKeyPair('ES256');
const rs = await generateKeyPair('RS256');
const other = await generateKeyPair('ES256');
const nestApp = await createApp({ pool, config, storage: createStorage(config) });
const app = nestClient(nestApp);

let baseUrl = '';
async function listening() {
  if (!baseUrl) {
    await nestApp.listen(0, '127.0.0.1');
    baseUrl = `http://127.0.0.1:${(nestApp.getHttpServer().address() as AddressInfo).port}`;
  }
  return baseUrl;
}

beforeEach(() => resetDatabase(admin));
afterAll(async () => {
  await nestApp.close();
  await admin.end();
  await pool.end();
  await rm(dataDir, { recursive: true, force: true });
});

describe('health', () => {
  test('/health 는 DB 없이 200, /health/ready 는 DB 를 본다', async () => {
    const live = await readJson(await app.request('/health'));
    expect(live).toMatchObject({ status: 200, body: { status: 'ok' } });
    const ready = await readJson(await app.request('/health/ready'));
    expect(ready).toMatchObject({ status: 200, body: { status: 'ok', checks: { database: 'ok' } } });
  });

  test('DB 가 안 되면 /health/ready 만 503', async () => {
    const dead = new pg.Pool({ connectionString: 'postgres://nobody@127.0.0.1:1/none', connectionTimeoutMillis: 500 });
    const broken = await createApp({ pool: dead, config, storage: createStorage(config) });
    const client = nestClient(broken);
    try {
      expect((await client.request('/health')).status).toBe(200);
      const ready = await readJson(await client.request('/health/ready'));
      expect(ready).toMatchObject({ status: 503, body: { status: 'unavailable', checks: { database: 'fail' } } });
    } finally {
      await broken.close();
      await dead.end();
    }
  });

  test('없는 경로는 503 이 아니라 404 not_found', async () => {
    const missing = await readJson(await app.request('/nope'));
    expect(missing).toMatchObject({ status: 404, body: { error: { code: 'not_found' } } });
  });
});

describe('local media', () => {
  const inv = randomUUID();
  const photo = randomUUID();

  test('DATA_DIR 사진을 /inv/... 로 준다', async () => {
    await mkdir(path.join(dataDir, 'inv', inv, photo), { recursive: true });
    await writeFile(path.join(dataDir, 'inv', inv, photo, 'w800.webp'), Buffer.from('RIFFwebp'));
    await writeFile(path.join(dataDir, 'inv', inv, photo, 'original.jpg'), Buffer.from('orig'));
    const response = await fetch(`${await listening()}/inv/${inv}/${photo}/w800.webp`);
    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toContain('image/webp');
    expect(response.headers.get('cross-origin-resource-policy')).toBe('cross-origin');
    expect(await response.text()).toBe('RIFFwebp');
    expect((await app.request(`/inv/${inv}/${photo}/original.jpg`)).status).toBe(404);
    expect((await app.request(`/inv/${inv}/${photo}/w400.webp`)).status).toBe(404);
  });

  test('경로 이탈과 잘못된 키는 404', async () => {
    await writeFile(path.join(dataDir, 'secret.webp'), 'secret');
    for (const url of [
      `/inv/${inv}/${photo}/..%2F..%2F..%2Fsecret.webp`,
      `/inv/${inv}/..%2F..%2Fsecret.webp`,
      `/inv/not-a-uuid/${photo}/w800.webp`,
      `/inv/${inv}/${photo}/w800.exe`,
      `/inv/..%2F${inv}/${photo}/w800.webp`,
    ]) {
      const response = await readJson(await app.request(url));
      expect(response.status, url).toBe(404);
    }
  });

  test('serveLocalMedia 가 꺼지면 404', async () => {
    const off = testConfig({ dataDir, serveLocalMedia: false });
    const closed = await createApp({ pool, config: off, storage: createStorage(off) });
    try {
      expect((await nestClient(closed).request(`/inv/${inv}/${photo}/w800.webp`)).status).toBe(404);
    } finally {
      await closed.close();
    }
  });
});

describe('config', () => {
  const base = { DATABASE_URL: 'postgres://x', SUPABASE_JWT_SECRET: 's', INVIFE_LINK_SECRET: 'l' };

  test('INVIFE_PUBLIC_BASE_URL 기본값은 PORT 를 따른다', () => {
    expect(loadConfig({ ...base, PORT: '9911' }).publicBaseUrl).toBe('http://localhost:9911');
    expect(loadConfig({ ...base }).publicBaseUrl).toBe('http://localhost:8787');
    expect(loadConfig({ ...base, PORT: '9911', INVIFE_PUBLIC_BASE_URL: 'https://api.example' }).publicBaseUrl).toBe('https://api.example');
  });

  test('JWKS 주소는 SUPABASE_URL 에서 만든다', () => {
    expect(loadConfig({ ...base, SUPABASE_URL: 'http://127.0.0.1:54321/' }).jwksUrl).toBe(
      'http://127.0.0.1:54321/auth/v1/.well-known/jwks.json',
    );
    expect(loadConfig({ ...base, SUPABASE_URL: 'http://a', SUPABASE_JWKS_URL: 'http://b/jwks' }).jwksUrl).toBe('http://b/jwks');
  });

  test('로컬 사진 서빙은 운영·R2 에서 꺼진다', () => {
    expect(loadConfig({ ...base }).serveLocalMedia).toBe(true);
    expect(loadConfig({ ...base, NODE_ENV: 'production' }).serveLocalMedia).toBe(false);
    expect(loadConfig({ ...base, SERVE_LOCAL_MEDIA: 'false' }).serveLocalMedia).toBe(false);
  });
});

describe('JWKS', () => {
  let server: Server;
  let jwksUrl = '';
  let hits = 0;

  async function sign(alg: 'ES256' | 'RS256', key: KeyLike, kid?: string, sub = randomUUID()) {
    return new SignJWT({ role: 'authenticated', is_anonymous: false })
      .setProtectedHeader(kid ? { alg, kid } : { alg })
      .setSubject(sub)
      .setIssuedAt()
      .setExpirationTime('5m')
      .sign(key);
  }

  test('ES256·RS256 은 kid 로 키를 고르고, HS256 레거시도 받는다', async () => {
    const keys = [
      { ...(await exportJWK(es.publicKey)), kid: 'es-1', alg: 'ES256', use: 'sig' },
      { ...(await exportJWK(rs.publicKey)), kid: 'rs-1', alg: 'RS256', use: 'sig' },
    ];
    server = createServer((req, res) => {
      hits += 1;
      res.setHeader('content-type', 'application/json');
      res.end(JSON.stringify({ keys }));
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    jwksUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}/auth/v1/.well-known/jwks.json`;
    try {
      const verify = createTokenVerifier({ jwtSecret: JWT_SECRET, jwksUrl });
      const sub = randomUUID();
      expect((await verify(await sign('ES256', es.privateKey, 'es-1', sub))).sub).toBe(sub);
      expect((await verify(await sign('RS256', rs.privateKey, 'rs-1'))).sub).toBeTruthy();
      expect(hits).toBe(1); // 캐시

      // kid 가 다른 키를 가리키면 실패, 모르는 kid·kid 없음도 실패
      await expect(verify(await sign('ES256', es.privateKey, 'rs-1'))).rejects.toThrow();
      await expect(verify(await sign('ES256', other.privateKey, 'es-1'))).rejects.toThrow();
      await expect(verify(await sign('ES256', other.privateKey, 'unknown'))).rejects.toThrow();
      await expect(verify(await sign('ES256', es.privateKey))).rejects.toThrow();

      const hs = await new SignJWT({ role: 'authenticated' })
        .setProtectedHeader({ alg: 'HS256' })
        .setSubject(sub)
        .setExpirationTime('5m')
        .sign(new TextEncoder().encode(JWT_SECRET));
      expect((await verify(hs)).sub).toBe(sub);
      await expect(createTokenVerifier({ jwtSecret: '', jwksUrl })(hs)).rejects.toThrow();
      await expect(createTokenVerifier({ jwtSecret: JWT_SECRET, jwksUrl: '' })(await sign('ES256', es.privateKey, 'es-1'))).rejects.toThrow();

      // 앱 가드도 비대칭 토큰을 받는다
      const user = randomUUID();
      await insertUser(admin, user, false);
      const guarded = testConfig({ jwksUrl });
      const withJwks = await createApp({ pool, config: guarded, storage: createStorage(guarded) });
      try {
        const token = await sign('ES256', es.privateKey, 'es-1', user);
        const session = await nestClient(withJwks).request('/v1/editor/session', { headers: { authorization: `Bearer ${token}` } });
        expect(session.status).toBe(200);
        const forged = await sign('ES256', other.privateKey, 'es-1', user);
        const denied = await readJson(await nestClient(withJwks).request('/v1/editor/session', { headers: { authorization: `Bearer ${forged}` } }));
        expect(denied).toMatchObject({ status: 401, body: { error: { code: 'unauthorized' } } });
      } finally {
        await withJwks.close();
      }
    } finally {
      await new Promise((resolve) => server.close(resolve));
    }
  });
});

describe('rebuild worker', () => {
  async function seed(slug: string, action: string, revision = 1) {
    const owner = randomUUID();
    const invitation = randomUUID();
    await insertUser(admin, owner, false);
    await admin.query(`insert into invitations (id, owner_id, slug, groom_name) values ($1, $2, $3, '김신랑')`, [invitation, owner, slug]);
    await admin.query(
      `insert into static_rebuilds (invitation_id, owner_id, slug, action, revision, page_path, document_path)
       values ($1, $2, $3, $4, $5, $6, $7)`,
      [invitation, owner, slug, action, revision, `/i/${slug}/`, `/v1/invitations/${slug}`],
    );
  }

  test('지우고, 한 번 빌드하고, ack 한다. 빌드가 실패하면 ack 하지 않는다', async () => {
    const out = await mkdtemp(path.join(tmpdir(), 'invife-out-'));
    await mkdir(path.join(out, 'i', 'goneslug01'), { recursive: true });
    await writeFile(path.join(out, 'i', 'goneslug01', 'index.html'), 'old');
    await mkdir(path.join(out, 'i', 'keepslug01'), { recursive: true });
    await seed('goneslug01', 'unpublish');
    await seed('newslug001', 'publish');
    await seed('editslug01', 'apply', 3);
    const apiBase = await listening();
    const runs: Array<{ command: string; cwd: string; env: NodeJS.ProcessEnv }> = [];
    const options = {
      ...workerOptionsFromEnv({ REBUILD_API_BASE_URL: apiBase, STATIC_REBUILD_TOKEN: 'rebuild-local-token', REBUILD_OUT_DIR: out }, '/repo/backend'),
    };
    expect(options.cwd).toBe('/repo/frontend');
    expect(options.command).toBe('npm run build');

    const failed = await processBatch({ ...options, run: async () => { throw new Error('build failed'); } }).catch((error: Error) => error);
    expect(failed).toBeInstanceOf(Error);
    const pending = await admin.query('select count(*)::int as n from static_rebuilds where acked_at is null');
    expect(pending.rows[0].n).toBe(3);

    const result = await processBatch({ ...options, run: async (command, opts) => { runs.push({ command, ...opts }); } });
    expect(result).toMatchObject({ received: 3, removed: ['/i/goneslug01/'], built: true, acked: 3 });
    expect(runs).toHaveLength(1);
    expect(runs[0]?.env).toMatchObject({ NEXT_PUBLIC_DATA_SOURCE: 'api', NEXT_PUBLIC_API_BASE_URL: apiBase, NEXT_PUBLIC_R2_BASE_URL: apiBase });
    expect(await readdir(path.join(out, 'i'))).toEqual(['keepslug01']);
    const after = await admin.query('select count(*)::int as n from static_rebuilds where acked_at is null');
    expect(after.rows[0].n).toBe(0);

    const empty = await processBatch({ ...options, run: async () => { throw new Error('should not run'); } });
    expect(empty).toMatchObject({ received: 0, built: false });

    const wrong = await processBatch({ ...options, token: 'wrong' }).catch((error: Error) => error.message);
    expect(wrong).toContain('401');
    await rm(out, { recursive: true, force: true });
  });

  test('안전하지 않은 slug·경로는 지우지 않는다', () => {
    expect(pageDir('/out', { slug: 'ok-slug-123', pagePath: '/i/ok-slug-123/' })).toBe('/out/i/ok-slug-123');
    expect(pageDir('/out', { slug: '..', pagePath: '/i/../' })).toBeNull();
    expect(pageDir('/out', { slug: 'aaaaaaaaaa', pagePath: '/i/bbbbbbbbbb/' })).toBeNull();
    expect(pageDir('/out', { slug: 'a/../../x', pagePath: '/i/a/../../x/' })).toBeNull();
    expect(buildEnv({ NEXT_PUBLIC_R2_BASE_URL: 'https://cdn' }, 'http://api').NEXT_PUBLIC_R2_BASE_URL).toBe('https://cdn');
  });
});

describe('local db helpers', () => {
  test('Supabase CLI 버전과 로컬 주소 판정', () => {
    expect(supabaseVersion('20261117143000_init.sql')).toBe('20261117143000');
    expect(isLocalDatabaseUrl('postgresql://postgres:postgres@127.0.0.1:54322/postgres')).toBe(true);
    expect(isLocalDatabaseUrl('postgres://ubuntu@/invife?host=/tmp/sock&port=55432')).toBe(true);
    expect(isLocalDatabaseUrl('postgresql://postgres:x@db.abcd.supabase.co:5432/postgres')).toBe(false);
  });
});
