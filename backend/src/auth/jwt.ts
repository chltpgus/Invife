import { createRemoteJWKSet, decodeProtectedHeader, jwtVerify, type JWTPayload } from 'jose';

export type AuthClaims = {
  sub: string;
  isAnonymous: boolean;
  admin: boolean;
};

export type TokenVerifier = (token: string) => Promise<AuthClaims>;

/** Supabase Auth 비대칭 서명 키. https://supabase.com/docs/guides/auth/signing-keys */
const ASYMMETRIC = ['ES256', 'RS256'] as const;

export type VerifierOptions = {
  /** 레거시 JWT secret(또는 공유 시크릿 서명 키). 비우면 HS256 은 거절 */
  jwtSecret: string;
  /** `${SUPABASE_URL}/auth/v1/.well-known/jwks.json`. 비우면 ES256·RS256 은 거절 */
  jwksUrl: string;
  /** JWKS 메모리 캐시. Supabase 엣지가 10분 캐시하므로 기본 10분 */
  cacheMaxAgeMs?: number;
  /** 모르는 kid 를 만나 다시 받기까지 최소 간격 */
  cooldownMs?: number;
};

/**
 * 토큰 헤더의 alg 로 검증 방법을 고른다.
 * - HS256: SUPABASE_JWT_SECRET (레거시)
 * - ES256 / RS256: JWKS 에서 kid 로 공개키를 찾는다. 키는 캐시하고, 모르는 kid 면 cooldown 뒤 다시 받는다.
 */
export function createTokenVerifier(options: VerifierOptions): TokenVerifier {
  const secret = options.jwtSecret ? new TextEncoder().encode(options.jwtSecret) : null;
  const jwks = options.jwksUrl
    ? createRemoteJWKSet(new URL(options.jwksUrl), {
        cacheMaxAge: options.cacheMaxAgeMs ?? 10 * 60_000,
        cooldownDuration: options.cooldownMs ?? 30_000,
        timeoutDuration: 5_000,
      })
    : null;

  return async (token: string) => {
    const header = decodeProtectedHeader(token);
    let payload: JWTPayload;
    if (header.alg === 'HS256') {
      if (!secret) throw new Error('hs256 disabled');
      ({ payload } = await jwtVerify(token, secret, { algorithms: ['HS256'] }));
    } else if (header.alg && (ASYMMETRIC as readonly string[]).includes(header.alg)) {
      if (!jwks) throw new Error('jwks disabled');
      if (!header.kid) throw new Error('missing kid');
      ({ payload } = await jwtVerify(token, jwks, { algorithms: [...ASYMMETRIC] }));
    } else {
      throw new Error('unsupported alg');
    }
    return claimsOf(payload);
  };
}

/** HS256 만 쓰는 예전 호출부용. */
export async function verifyAccessToken(token: string, secret: string): Promise<AuthClaims> {
  return createTokenVerifier({ jwtSecret: secret, jwksUrl: '' })(token);
}

function claimsOf(payload: JWTPayload): AuthClaims {
  const sub = typeof payload.sub === 'string' ? payload.sub : '';
  if (!sub) throw new Error('missing sub');
  const appMeta = isRecord(payload.app_metadata) ? payload.app_metadata : {};
  return {
    sub,
    isAnonymous: payload.is_anonymous === true,
    admin: appMeta.role === 'admin',
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

export function bearer(header: string | undefined): string | null {
  if (!header) return null;
  const [scheme, token] = header.split(' ');
  if (scheme?.toLowerCase() !== 'bearer' || !token) return null;
  return token;
}
