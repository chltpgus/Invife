// 테스트용 Postgres 접속. 기본값(유닉스 소켓 /var/run/postgresql, 슈퍼유저 ubuntu, 5432)은 CI 와 같다.
// CI 는 `sudo -u ubuntu npm test` 로 돌아 CI 같은 환경 변수가 넘어오지 않으므로 기본 포트를 바꾸지 않는다.
// 로컬에서 5432 의 다른 DB 와 겹치지 않게 하려면 TEST_PGPORT(예: 55432)로 테스트 전용 Postgres 를 고른다.
// 바꿀 수 있는 것: TEST_PGHOST, TEST_PGPORT, TEST_PGUSER, TEST_PGPASSWORD, TEST_PGDATABASE, TEST_APP_HOST, TEST_APP_PASSWORD.
export type TestPg = {
  /** 슈퍼유저 접속 호스트. 소켓 디렉터리 또는 호스트 이름 */
  host: string;
  port: number;
  user: string;
  password: string | undefined;
  database: string;
  /** 앱 역할 invife_app 이 TCP 로 붙는 호스트 */
  appHost: string;
  appPassword: string;
};

export function testPg(env: NodeJS.ProcessEnv = process.env): TestPg {
  const port = Number(env.TEST_PGPORT || 5432);
  return {
    host: env.TEST_PGHOST || '/var/run/postgresql',
    port: Number.isInteger(port) && port > 0 ? port : 5432,
    user: env.TEST_PGUSER || 'ubuntu',
    password: env.TEST_PGPASSWORD || undefined,
    database: env.TEST_PGDATABASE || 'invife_test',
    appHost: env.TEST_APP_HOST || '127.0.0.1',
    appPassword: env.TEST_APP_PASSWORD || 'invife_app',
  };
}

export function adminConnection(pg: TestPg, database = pg.database) {
  return { host: pg.host, port: pg.port, user: pg.user, password: pg.password, database };
}

export function appDatabaseUrl(pg: TestPg): string {
  return `postgres://invife_app:${encodeURIComponent(pg.appPassword)}@${pg.appHost}:${pg.port}/${pg.database}`;
}

export function adminDatabaseUrl(pg: TestPg): string {
  const auth = pg.password ? `${encodeURIComponent(pg.user)}:${encodeURIComponent(pg.password)}` : encodeURIComponent(pg.user);
  if (pg.host.startsWith('/')) return `postgres://${auth}@/${pg.database}?host=${encodeURIComponent(pg.host)}&port=${pg.port}`;
  return `postgres://${auth}@${pg.host}:${pg.port}/${pg.database}`;
}
