import { spawn } from 'node:child_process';
import { rm } from 'node:fs/promises';
import path from 'node:path';

/**
 * 로컬 정적 재생성 워커. 제작자 계약 8.1 의 큐를 소비한다.
 *
 * 1. GET {apiBase}/v1/rebuilds?limit=100 (Bearer STATIC_REBUILD_TOKEN)
 * 2. unpublish·delete: {outDir}/i/{slug}/ 를 바로 지운다.
 *    publish·apply: {apiBase}{documentPath} 가 열리는지 확인만 한다(프론트 빌드가 같은 JSON 을 받는다).
 * 3. 한 배치에 한 번 프론트 빌드 명령(기본 `npm run build`, cwd ../frontend)을 돌린다.
 *    프론트는 `output: 'export'` 라 초대장 한 장만 따로 굽지 못한다. 빌드는 GET /v1/invitations 의
 *    모든 slug 로 out/i/{slug}/ 를 다시 만들고, 목록에 없는 slug 는 만들지 않는다.
 *    공개 목록이 비어 있으면 next build 가 실패하므로 명령을 건너뛰고 ack 만 한다.
 * 4. 명령이 성공하면(또는 빈 목록으로 건너뛰면) POST /v1/rebuilds/ack. 실패하면 ack 하지 않아 다음 폴링에서 다시 한다.
 */
export type Rebuild = {
  id: string;
  action: 'publish' | 'apply' | 'unpublish' | 'delete';
  slug: string;
  revision: number;
  pagePath: string;
  documentPath: string;
  createdAt?: string;
};

export type RunCommand = (command: string, options: { cwd: string; env: NodeJS.ProcessEnv }) => Promise<void>;

export type WorkerOptions = {
  apiBase: string;
  token: string;
  /** 정적 출력 폴더. 기본 ../frontend/out */
  outDir: string;
  /** 비우거나 'none' 이면 빌드하지 않는다(지우기와 ack 만) */
  command: string;
  cwd: string;
  /** 빌드 명령에 넘길 환경. 기본은 process.env 위에 NEXT_PUBLIC_DATA_SOURCE=api 등 */
  env: NodeJS.ProcessEnv;
  fetchImpl?: typeof fetch;
  run?: RunCommand;
  log?: (line: string) => void;
};

export type BatchResult = {
  received: number;
  removed: string[];
  built: boolean;
  /** 공개 목록이 비어 빌드를 건너뛰고 ack 만 했다 */
  skippedEmpty: boolean;
  acked: number;
  missingDocuments: string[];
};

// invitations.slug 체크 제약과 같다.
const SLUG = /^[A-Za-z0-9_-]{10,16}$/;

export function buildEnv(base: NodeJS.ProcessEnv, apiBase: string): NodeJS.ProcessEnv {
  return {
    ...base,
    NEXT_PUBLIC_DATA_SOURCE: 'api',
    NEXT_PUBLIC_API_BASE_URL: base.NEXT_PUBLIC_API_BASE_URL || apiBase,
    // 로컬은 R2 가 없으니 사진 상대 키를 이 서버의 GET /inv/... 로 연다.
    NEXT_PUBLIC_R2_BASE_URL: base.NEXT_PUBLIC_R2_BASE_URL || apiBase,
  };
}

export function workerOptionsFromEnv(env: NodeJS.ProcessEnv = process.env, cwd = process.cwd()): WorkerOptions {
  const port = env.PORT || '8787';
  const apiBase = (env.REBUILD_API_BASE_URL || env.INVIFE_PUBLIC_BASE_URL || `http://localhost:${port}`).replace(/\/$/, '');
  const frontend = path.resolve(cwd, env.REBUILD_CWD || '../frontend');
  return {
    apiBase,
    token: env.STATIC_REBUILD_TOKEN ?? '',
    outDir: path.resolve(cwd, env.REBUILD_OUT_DIR || path.join(frontend, 'out')),
    command: env.REBUILD_COMMAND ?? 'npm run build',
    cwd: frontend,
    env: buildEnv(env, apiBase),
  };
}

export const spawnCommand: RunCommand = (command, options) =>
  new Promise((resolve, reject) => {
    const child = spawn(command, { cwd: options.cwd, env: options.env, shell: true, stdio: 'inherit' });
    child.on('error', reject);
    child.on('exit', (code) => (code === 0 ? resolve() : reject(new Error(`rebuild command exited ${code}`))));
  });

/** pagePath 가 정확히 /i/{slug}/ 이고 slug 가 안전할 때만 outDir 안의 경로를 준다. */
export function pageDir(outDir: string, item: Pick<Rebuild, 'slug' | 'pagePath'>): string | null {
  if (!SLUG.test(item.slug) || item.pagePath !== `/i/${item.slug}/`) return null;
  const dir = path.resolve(outDir, 'i', item.slug);
  const root = path.resolve(outDir, 'i');
  return dir.startsWith(root + path.sep) ? dir : null;
}


/** GET /v1/invitations 가 빈 배열이면 true. 인증 없이 연다. 응답이 배열이 아니면 빌드를 막지 않는다. */
async function publicListEmpty(fetchImpl: typeof fetch, apiBase: string): Promise<boolean> {
  const response = await fetchImpl(`${apiBase}/v1/invitations`);
  if (!response.ok) throw new Error(`GET /v1/invitations ${response.status}`);
  const body = (await response.json()) as unknown;
  return Array.isArray(body) && body.length === 0;
}

export async function processBatch(options: WorkerOptions): Promise<BatchResult> {
  const fetchImpl = options.fetchImpl ?? fetch;
  const run = options.run ?? spawnCommand;
  const log = options.log ?? (() => {});
  const headers = { authorization: `Bearer ${options.token}` };
  const result: BatchResult = { received: 0, removed: [], built: false, skippedEmpty: false, acked: 0, missingDocuments: [] };

  const listed = await fetchImpl(`${options.apiBase}/v1/rebuilds?limit=100`, { headers });
  if (!listed.ok) throw new Error(`GET /v1/rebuilds ${listed.status}`);
  const { rebuilds } = (await listed.json()) as { rebuilds: Rebuild[] };
  result.received = rebuilds.length;
  if (rebuilds.length === 0) return result;

  for (const item of rebuilds) {
    if (item.action === 'unpublish' || item.action === 'delete') {
      const dir = pageDir(options.outDir, item);
      if (!dir) {
        log(`[rebuild] skip unsafe path ${JSON.stringify(item.pagePath)}`);
        continue;
      }
      await rm(dir, { recursive: true, force: true });
      result.removed.push(item.pagePath);
      log(`[rebuild] ${item.action} ${item.pagePath} removed`);
    } else {
      const document = await fetchImpl(`${options.apiBase}${item.documentPath}`);
      if (!document.ok) {
        // 그 사이 발행 취소됐을 수 있다. 빌드가 목록에서 빼므로 막지 않는다.
        result.missingDocuments.push(item.documentPath);
        log(`[rebuild] ${item.action} ${item.documentPath} → ${document.status}`);
      } else {
        await document.arrayBuffer();
      }
    }
  }

  const command = options.command.trim();
  const shouldBuild = Boolean(command && command !== 'none');
  if (shouldBuild && (await publicListEmpty(fetchImpl, options.apiBase))) {
    result.skippedEmpty = true;
    log('[rebuild] public list empty — skip build, ack');
  } else if (shouldBuild) {
    log(`[rebuild] ${command} (cwd ${options.cwd})`);
    await run(command, { cwd: options.cwd, env: options.env });
    result.built = true;
  }

  const ack = await fetchImpl(`${options.apiBase}/v1/rebuilds/ack`, {
    method: 'POST',
    headers: { ...headers, 'content-type': 'application/json' },
    body: JSON.stringify({ ids: rebuilds.map((item) => item.id) }),
  });
  if (!ack.ok) throw new Error(`POST /v1/rebuilds/ack ${ack.status}`);
  result.acked = ((await ack.json()) as { acked: number }).acked;
  return result;
}
