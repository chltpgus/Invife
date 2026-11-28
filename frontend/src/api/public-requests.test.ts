import type { InternalAxiosRequestConfig } from 'axios';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

// api 모드 + Supabase 설정. 토큰을 구하면 닿지 않는 Supabase 로 익명 로그인을 시도하다 실패한다.
beforeAll(() => {
  vi.stubEnv('NEXT_PUBLIC_DATA_SOURCE', 'api');
  vi.stubEnv('NEXT_PUBLIC_API_BASE_URL', 'https://api.example');
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'http://127.0.0.1:9');
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_ANON_KEY', 'anon');
  vi.resetModules();
});

afterAll(() => {
  vi.unstubAllEnvs();
});

async function capture() {
  const { clientInstance } = await import('@/api/clientInstance');
  const seen: InternalAxiosRequestConfig[] = [];
  clientInstance.axios.defaults.adapter = async (config) => {
    seen.push(config);
    const data = config.url === '/v1/invitations' ? [{ slug: 'minjun-seoyeon' }] : { slug: 'minjun-seoyeon' };
    return { data, status: 200, statusText: 'OK', headers: {}, config };
  };
  return seen;
}

describe('공개 요청', () => {
  it('공개 초대장과 하객 RSVP 는 익명 로그인 없이 토큰 없이 보낸다', async () => {
    const seen = await capture();
    const { createApiGuestDataSource } = await import('@/data/api-source');
    const { createApiRsvpClient } = await import('@/rsvp/client');
    const source = createApiGuestDataSource();
    await expect(source.listStaticParams()).resolves.toEqual([{ slug: 'minjun-seoyeon' }]);
    await expect(source.getInvitation('minjun-seoyeon')).resolves.toEqual({ slug: 'minjun-seoyeon' });
    await createApiRsvpClient('https://api.example').context({ slug: 'minjun-seoyeon' });
    expect(seen.map((config) => config.url)).toEqual(['/v1/invitations', '/v1/invitations/minjun-seoyeon', '/functions/v1/rsvp-context']);
    expect(seen.every((config) => !config.headers.has('Authorization'))).toBe(true);
  });
});
