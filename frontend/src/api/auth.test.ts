import { beforeEach, describe, expect, it, vi } from 'vitest';

const signInAnonymously = vi.fn();
const getSession = vi.fn();

vi.mock('@supabase/supabase-js', () => ({
  createClient: () => ({ auth: { getSession, signInAnonymously } }),
}));

async function load(turnstileSiteKey: string) {
  vi.resetModules();
  vi.doMock('@/env', () => ({
    env: { dataSource: 'api', supabaseUrl: 'https://supabase.test', supabaseAnonKey: 'anon', turnstileSiteKey },
  }));
  return import('@/api/auth');
}

describe('익명 로그인 캡차', () => {
  beforeEach(() => {
    signInAnonymously.mockReset();
    getSession.mockReset().mockResolvedValue({ data: { session: null } });
  });

  it('토큰을 captchaToken 으로 보내고 captcha_failed 를 구분한다', async () => {
    signInAnonymously.mockResolvedValue({ data: {}, error: { code: 'captcha_failed', status: 400 } });
    const { signInAnonymous } = await load('site-key');
    await expect(signInAnonymous('token')).resolves.toEqual({ ok: false, code: 'captcha_failed' });
    expect(signInAnonymously).toHaveBeenCalledWith({ options: { captchaToken: 'token' } });
  });

  it('속도 제한은 일반 실패다', async () => {
    signInAnonymously.mockResolvedValue({ data: {}, error: { code: 'over_request_rate_limit', status: 429 } });
    const { signInAnonymous } = await load('site-key');
    await expect(signInAnonymous('token')).resolves.toEqual({ ok: false, code: 'failed' });
  });

  it('사이트 키가 없으면 토큰 없이 로그인한다', async () => {
    signInAnonymously.mockResolvedValue({ data: { session: { access_token: 'jwt' } }, error: null });
    const { accessToken } = await load('');
    await expect(accessToken()).resolves.toBe('jwt');
    expect(signInAnonymously).toHaveBeenCalledWith();
  });

  it('사이트 키가 있으면 토큰 없이는 로그인하지 않는다', async () => {
    const { accessToken } = await load('site-key');
    await expect(accessToken()).resolves.toBeNull();
    expect(signInAnonymously).not.toHaveBeenCalled();
  });
});
