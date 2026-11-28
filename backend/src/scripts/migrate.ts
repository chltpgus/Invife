import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import { migrationVersion, supabaseVersion } from './local-db';

// 권장 로컬 흐름은 `npx supabase start` 하나다. Supabase CLI 가 supabase/migrations 를 적용하고
// supabase_migrations.schema_migrations 에 버전(파일 이름 앞 숫자)을 남긴다.
// 이 스크립트는 Docker 없이 순정 Postgres 를 쓸 때와 운영 적용용이다. 두 기록을 모두 읽어
// 이미 적용된 마이그레이션은 건너뛰므로, supabase start 뒤에 실수로 돌려도 두 번 적용하지 않는다.
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const databaseUrl = process.env.DATABASE_URL;
const adminUrl = process.env.ADMIN_DATABASE_URL || databaseUrl;
if (!adminUrl) throw new Error('ADMIN_DATABASE_URL 또는 DATABASE_URL 이 필요합니다.');


const client = new pg.Client({ connectionString: adminUrl });
await client.connect();
try {
  const auth = await client.query<{ exists: string | null }>("select to_regprocedure('auth.uid()') as exists");
  if (!auth.rows[0]?.exists) {
    const stub = await readFile(path.join(root, 'supabase/testing/auth-stub.sql'), 'utf8');
    await client.query(stub);
    console.log('applied auth stub');
  }
  await client.query(`
    create table if not exists public.invife_schema_migrations (
      version text primary key,
      applied_at timestamptz not null default now()
    )
  `);
  const ours = new Set(
    (await client.query<{ version: string }>('select version from public.invife_schema_migrations')).rows.map((row) => row.version),
  );
  const cli = new Set<string>();
  const hasCli = await client.query<{ name: string | null }>("select to_regclass('supabase_migrations.schema_migrations')::text as name");
  if (hasCli.rows[0]?.name) {
    const rows = await client.query<{ version: string }>('select version from supabase_migrations.schema_migrations');
    for (const row of rows.rows) cli.add(String(row.version));
  }

  const dir = path.join(root, 'supabase/migrations');
  const files = (await readdir(dir)).filter((name) => name.endsWith('.sql')).sort();
  for (const file of files) {
    const version = migrationVersion(file);
    if (ours.has(version)) continue;
    if (cli.has(supabaseVersion(file))) {
      // supabase start 가 이미 적용했다. 기록만 맞춘다.
      await client.query('insert into public.invife_schema_migrations (version) values ($1) on conflict do nothing', [version]);
      console.log(`skip ${file} (supabase CLI 가 이미 적용)`);
      continue;
    }
    const sql = await readFile(path.join(dir, file), 'utf8');
    await client.query('begin');
    try {
      await client.query(sql);
      await client.query('insert into public.invife_schema_migrations (version) values ($1)', [version]);
      await client.query('commit');
      console.log(`applied ${file}`);
    } catch (error) {
      await client.query('rollback');
      throw error;
    }
  }
} finally {
  await client.end();
}
