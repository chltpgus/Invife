import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { contentSecurityPolicy } from '@/csp';

const policy = contentSecurityPolicy({ apiBaseUrl: '', r2BaseUrl: '' });

describe('호스트 설정', () => {
  it('Cloudflare 와 Vercel 이 같은 리라이트·헤더를 쓴다', () => {
    const headers = readFileSync(new URL('../public/_headers', import.meta.url), 'utf8');
    const vercel = JSON.parse(readFileSync(new URL('../vercel.json', import.meta.url), 'utf8')) as {
      rewrites: { source: string; destination: string }[];
      headers: { source: string; headers: { key: string; value: string }[] }[];
    };
    const redirects = readFileSync(new URL('../public/_redirects', import.meta.url), 'utf8')
      .split('\n')
      .filter((line) => line.trim() && !line.startsWith('#'))
      .map((line) => line.trim().split(/\s+/));
    expect(redirects).toEqual(vercel.rewrites.map((rule) => [rule.source, rule.destination, '200']));
    expect(vercel.rewrites.map((rule) => rule.source)).toEqual([
      '/i/:slug/g/:token',
      '/i/:slug/g/:token/',
      '/i/:slug/s/:token',
      '/i/:slug/s/:token/',
      '/edit/:id/publish',
      '/edit/:id/publish/',
      '/edit/:id/published',
      '/edit/:id/published/',
      '/edit/:id',
      '/edit/:id/',
      '/dashboard/:id/guests',
      '/dashboard/:id/guests/',
      '/dashboard/:id/rsvp',
      '/dashboard/:id/rsvp/',
      '/dashboard/:id/settings',
      '/dashboard/:id/settings/',
      '/edit/:id/publish/index.txt',
      '/edit/:id/published/index.txt',
      '/edit/:id/index.txt',
      '/dashboard/:id/guests/index.txt',
      '/dashboard/:id/rsvp/index.txt',
      '/dashboard/:id/settings/index.txt',
    ]);
    const shared = vercel.headers[0]?.headers ?? [];
    expect(shared).toEqual([
      { key: 'Referrer-Policy', value: 'no-referrer' },
      { key: 'Content-Security-Policy', value: policy },
    ]);
    expect(headers).toContain('Referrer-Policy: no-referrer');
    expect(headers).toContain(`Content-Security-Policy: ${policy}`);
    expect(policy).toContain('https://*.kakaocdn.net');
    expect(policy).not.toContain('t1.kakaocdn.net');
  });

  it('하객 CSP 는 광고 스크립트 출처를 허용하지 않는다', () => {
    const scripts = policy.split('; ').filter((directive) => /^(script|frame)-src /.test(directive)).join(' ');
    // 애드핏은 t1.daumcdn.net, 애드센스는 googlesyndication·doubleclick 에서 스크립트와 프레임을 받는다.
    for (const host of ['daumcdn.net', 'googlesyndication.com', 'doubleclick.net']) expect(scripts).not.toContain(host);
  });

  it('Supabase 익명 로그인 출처는 connect-src 에만 붙는다', () => {
    const withSupabase = contentSecurityPolicy({ supabaseUrl: 'https://abc.supabase.co/' });
    expect(withSupabase).toMatch(/connect-src [^;]*https:\/\/abc\.supabase\.co/);
    expect(withSupabase).not.toMatch(/img-src [^;]*supabase/);
  });
});
