import { isIP } from 'node:net';
export class HttpError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    readonly details: {
      field?: string;
      reason?: string;
      retryAfter?: number;
      invitation?: unknown;
    } = {},
  ) {
    super(code);
  }
}

type PgLike = { code?: string; message?: string };

function asPg(error: unknown): PgLike | null {
  if (typeof error !== 'object' || error === null || !('code' in error)) return null;
  return error as PgLike;
}

export function mapDatabaseError(error: unknown): HttpError | null {
  const pgError = asPg(error);
  if (!pgError?.code || !/^[0-9A-Z]{5}$/.test(pgError.code)) {
    const text = `${pgError?.code ?? ''} ${error instanceof Error ? error.message : ''}`;
    if (/ECONNREFUSED|ENOTFOUND|ETIMEDOUT|ECONNRESET|timeout|Connection terminated/i.test(text)) {
      return new HttpError(503, 'unavailable');
    }
    return null;
  }
  if (pgError.code === '42501') {
    return new HttpError(403, 'forbidden', { reason: messageOf(pgError) });
  }
  if (pgError.code === 'P0002') return new HttpError(404, 'not_found');
  if (pgError.code === '28000') return new HttpError(403, 'claim_invalid');
  if (pgError.code === '23514') {
    const message = messageOf(pgError);
    if (message.includes('.')) return new HttpError(400, 'validation', { field: message, reason: 'required' });
    return new HttpError(400, 'validation', { reason: message });
  }
  if (['08000', '08001', '08003', '08006', '57P01', '53300'].includes(pgError.code)) {
    return new HttpError(503, 'unavailable');
  }
  return null;
}

function messageOf(error: PgLike): string {
  return (error.message ?? '').split('\n')[0] ?? '';
}

export function errorBody(error: HttpError): { status: number; body: Record<string, unknown>; retryAfter?: number } {
  const payload: Record<string, unknown> = { code: error.code };
  if (error.details.field) payload.field = error.details.field;
  if (error.details.reason) payload.reason = error.details.reason;
  if (error.details.retryAfter !== undefined) payload.retryAfter = error.details.retryAfter;
  const body: Record<string, unknown> = { error: payload };
  if (error.details.invitation) body.invitation = error.details.invitation;
  const etag = etagFrom(body);
  if (etag) body.etag = etag;
  return { status: error.status, body, retryAfter: error.details.retryAfter };
}

function etagFrom(body: Record<string, unknown>): string | null {
  if (typeof body.etag === 'string') return body.etag;
  const invitation = body.invitation;
  if (!invitation || typeof invitation !== 'object') return null;
  const record = invitation as Record<string, unknown>;
  if (typeof record.etag === 'string') return record.etag;
  if (typeof record.updatedAt === 'string') return record.updatedAt;
  return null;
}

/** 소켓 주소를 비교 가능한 형태로. IPv4-mapped IPv6(`::ffff:1.2.3.4`)는 IPv4 로, 대괄호·포트는 걷어 낸다. */
function normalizeIp(value: string | undefined): string | null {
  let ip = value?.trim() ?? '';
  if (!ip) return null;
  const bracket = /^\[([^\]]+)\](?::\d+)?$/.exec(ip);
  if (bracket?.[1]) ip = bracket[1];
  else if (/^\d{1,3}(?:\.\d{1,3}){3}:\d+$/.test(ip)) ip = ip.slice(0, ip.lastIndexOf(':'));
  if (ip.toLowerCase().startsWith('::ffff:') && isIP(ip.slice(7)) === 4) ip = ip.slice(7);
  return isIP(ip) ? ip.toLowerCase() : null;
}

type IpSource = { headers: Record<string, string | string[] | undefined>; socket?: { remoteAddress?: string } };

/**
 * 속도 제한과 Turnstile `remoteip` 에 쓰는 클라이언트 주소.
 * `hops`(TRUST_PROXY_HOPS)가 0 이면 X-Forwarded-For 를 무시하고 소켓 주소를 쓴다(헤더는 누구나 보낼 수 있다).
 * N>0 이면 우리 앞에 신뢰하는 프록시가 N 단 있다는 뜻이고, 가장 가까운 프록시가 붙인 오른쪽에서 N 번째 항목을 쓴다.
 * 항목이 모자라거나 주소 형식이 아니면 소켓 주소로 돌아간다.
 */
export function clientIp(request: IpSource, hops: number): string {
  const socket = normalizeIp(request.socket?.remoteAddress) ?? '0.0.0.0';
  if (!Number.isInteger(hops) || hops < 1) return socket;
  const header = request.headers['x-forwarded-for'];
  const joined = Array.isArray(header) ? header.join(',') : header;
  if (!joined) return socket;
  const entries = joined.split(',');
  return normalizeIp(entries[entries.length - hops]) ?? socket;
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
