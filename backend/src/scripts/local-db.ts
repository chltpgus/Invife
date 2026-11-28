/** Supabase CLI 는 `20261117143000_init.sql` 을 version `20261117143000` 으로 남긴다. */
export function supabaseVersion(file: string): string {
  return file.split('_')[0] ?? file;
}

export function migrationVersion(file: string): string {
  return file.replace(/\.sql$/, '');
}

/** localhost·127.0.0.1·::1 또는 유닉스 소켓(?host=/...)이면 로컬. */
export function isLocalDatabaseUrl(url: string): boolean {
  // `postgres://user@/db?host=/tmp/sock` 처럼 호스트가 빈 소켓 주소도 받는다.
  const parsed = new URL(url.replace(/@\//, '@localhost/'));
  const socket = parsed.searchParams.get('host');
  if (socket?.startsWith('/')) return !parsed.hostname || parsed.hostname === 'localhost';
  return ['localhost', '127.0.0.1', '::1', '[::1]', ''].includes(parsed.hostname);
}
