import { afterEach, describe, expect, it, vi } from 'vitest';
import { contentSecurityPolicy } from '@/csp';

const scriptSrc = () => contentSecurityPolicy({}).split('; ').find((directive) => directive.startsWith('script-src ')) ?? '';

afterEach(() => {
  vi.unstubAllEnvs();
});

describe('CSP', () => {
  // eval 이 막히면 next dev 가 하이드레이트하지 못해 테마 선택 같은 버튼이 모두 죽는다.
  it('next dev 에만 unsafe-eval 을 연다', () => {
    vi.stubEnv('NODE_ENV', 'development');
    expect(scriptSrc()).toContain("'unsafe-eval'");
    vi.stubEnv('NODE_ENV', 'production');
    expect(scriptSrc()).not.toContain("'unsafe-eval'");
  });

  it('주소 검색 화면은 프레임으로만 열고, 닫히는 daumcdn 은 열지 않는다', () => {
    const policy = contentSecurityPolicy({}).split('; ');
    expect(policy.find((directive) => directive.startsWith('frame-src '))).toContain('postcode.map.kakao.com');
    expect(scriptSrc()).toContain('https://*.kakaocdn.net');
    expect(scriptSrc()).not.toContain('daumcdn');
  });
});
