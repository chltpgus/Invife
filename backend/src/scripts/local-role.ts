import pg from 'pg';
import { isLocalDatabaseUrl } from './local-db';

// 로컬 전용. 마이그레이션은 invife_app 을 NOLOGIN·비밀번호 없이 만든다(운영 비밀번호를 SQL 에 넣지 않기 위해).
// 이 스크립트가 로컬 DB 에서만 LOGIN 과 비밀번호를 켠다. 비밀번호는 INVIFE_APP_PASSWORD 에서 읽는다.
// 운영 DB 의 invife_app 비밀번호는 콘솔·비밀 관리자에서 따로 정한다. 이 스크립트를 운영에 쓰지 않는다.
const adminUrl = process.env.ADMIN_DATABASE_URL;
const password = process.env.INVIFE_APP_PASSWORD;
const force = process.argv.includes('--allow-remote');

if (!adminUrl) throw new Error('ADMIN_DATABASE_URL 이 필요합니다(로컬 슈퍼유저).');
if (!password) throw new Error('INVIFE_APP_PASSWORD 가 필요합니다. 로컬 값은 .env.example 을 보세요.');
if (process.env.NODE_ENV === 'production') throw new Error('NODE_ENV=production 에서는 실행하지 않습니다.');

if (!force && !isLocalDatabaseUrl(adminUrl)) {
  throw new Error('ADMIN_DATABASE_URL 이 로컬이 아닙니다. 로컬 DB 에만 씁니다(정말 필요하면 --allow-remote).');
}

const client = new pg.Client({ connectionString: adminUrl });
await client.connect();
try {
  const literal = (await client.query<{ q: string }>('select quote_literal($1) as q', [password])).rows[0]?.q;
  if (!literal) throw new Error('password');
  const exists = await client.query('select 1 from pg_roles where rolname = $1', ['invife_app']);
  if (exists.rowCount) {
    await client.query(`alter role invife_app with login password ${literal}`);
  } else {
    // 마이그레이션 전에 돌려도 된다. 마이그레이션은 역할이 있으면 다시 만들지 않는다.
    await client.query(`create role invife_app with login noinherit nobypassrls password ${literal}`);
  }
  console.log('invife_app: LOGIN + 로컬 비밀번호 설정 완료');
} finally {
  await client.end();
}
