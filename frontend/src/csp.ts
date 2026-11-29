import { env } from '@/env';

/** 페이지 메타와 호스트 헤더가 같이 쓰는 CSP. API·R2·Supabase 출처는 있을 때만 붙인다. */
export function contentSecurityPolicy(
  extra: { apiBaseUrl?: string; r2BaseUrl?: string; supabaseUrl?: string } = {
    apiBaseUrl: env.apiBaseUrl,
    r2BaseUrl: env.r2BaseUrl,
    supabaseUrl: env.supabaseUrl,
  },
): string {
  const connect = ["'self'", 'https://dapi.kakao.com', 'https://*.kakao.com', 'https://*.daumcdn.net', 'https://kauth.kakao.com', 'https://kapi.kakao.com'];
  const images = ["'self'", 'data:', 'blob:', 'https://*.daumcdn.net', 'https://*.kakaocdn.net', 'https://dapi.kakao.com'];
  for (const [value, withImages] of [[extra.apiBaseUrl, true], [extra.r2BaseUrl, true], [extra.supabaseUrl, false]] as const) {
    if (!value) continue;
    try {
      const origin = new URL(value).origin;
      connect.push(origin);
      if (withImages) images.push(origin);
    } catch {
      /* 잘못된 URL 은 CSP 에 넣지 않는다 */
    }
  }
  // next dev 의 HMR·소스맵은 eval 을 쓴다. 빌드 결과물에는 붙지 않는다.
  const devEval = process.env.NODE_ENV === 'development' ? " 'unsafe-eval'" : '';
  return [
    "default-src 'self'",
    "base-uri 'self'",
    "object-src 'none'",
    "form-action 'self'",
    `script-src 'self' 'unsafe-inline'${devEval} https://dapi.kakao.com https://*.kakaocdn.net https://challenges.cloudflare.com`,
    "style-src 'self' 'unsafe-inline'",
    `img-src ${images.join(' ')}`,
    `connect-src ${connect.join(' ')}`,
    "font-src 'self'",
    // 주소 검색(우편번호 서비스) 화면. 스크립트는 위 *.kakaocdn.net 에서 받는다. 스킴을 빼면 https 페이지는 https 만, http 로컬은 그 스킴을 따른다(서비스가 페이지 스킴으로 프레임을 연다).
    'frame-src https://challenges.cloudflare.com postcode.map.kakao.com',
  ].join('; ');
}
