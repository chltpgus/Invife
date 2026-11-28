import { readdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import { adminConnection, adminDatabaseUrl, appDatabaseUrl, testPg } from './pg-env';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

export default async function setup() {
  const target = testPg();
  const database = pg.Client.prototype.escapeIdentifier(target.database);
  const admin = new pg.Client(adminConnection(target, 'postgres'));
  await admin.connect();
  // 테스트 전용 역할 비밀번호. 운영 비밀번호가 아니다.
  const role = await admin.query('select 1 from pg_roles where rolname = $1', ['invife_app']);
  const literal = (await admin.query<{ q: string }>('select quote_literal($1) as q', [target.appPassword])).rows[0]?.q;
  if (!role.rowCount) await admin.query(`create role invife_app with login noinherit nobypassrls password ${literal}`);
  else await admin.query(`alter role invife_app with login password ${literal}`);
  await admin.query(
    `select pg_terminate_backend(pid) from pg_stat_activity where datname = $1 and pid <> pg_backend_pid()`,
    [target.database],
  );
  await admin.query(`drop database if exists ${database}`);
  await admin.query(`create database ${database}`);
  await admin.end();

  const db = new pg.Client(adminConnection(target));
  await db.connect();
  const stub = await readFile(path.join(root, 'supabase/testing/auth-stub.sql'), 'utf8');
  await db.query(stub);
  const migrationDir = path.join(root, 'supabase/migrations');
  const migrations = (await readdir(migrationDir)).filter((name) => name.endsWith('.sql')).sort();
  for (const name of migrations) {
    await db.query(await readFile(path.join(migrationDir, name), 'utf8'));
  }
  await db.end();

  const databaseUrl = appDatabaseUrl(target);
  await writeFile(
    path.join(root, 'test/env.json'),
    JSON.stringify({
      DATABASE_URL: databaseUrl,
      ADMIN_DATABASE_URL: adminDatabaseUrl(target),
      SUPABASE_JWT_SECRET: 'test-jwt-secret-0123456789abcdef',
      INVIFE_LINK_SECRET: 'test-link-secret',
      DATA_DIR: path.join(root, '.data-test'),
    }),
  );
}
