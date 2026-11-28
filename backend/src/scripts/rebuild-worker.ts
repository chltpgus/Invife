import { processBatch, workerOptionsFromEnv } from '../rebuild/worker';

// 로컬 정적 재생성 워커. `npm run worker:rebuild` (계속 폴링) 또는 `npm run worker:rebuild -- --once`.
// 환경: STATIC_REBUILD_TOKEN(필수), REBUILD_API_BASE_URL, REBUILD_CWD, REBUILD_OUT_DIR, REBUILD_COMMAND, REBUILD_POLL_MS.
const options = { ...workerOptionsFromEnv(), log: (line: string) => console.log(line) };
if (!options.token) throw new Error('STATIC_REBUILD_TOKEN 이 필요합니다. 서버와 같은 값을 넣으세요.');
const once = process.argv.includes('--once');
const pollMs = Math.max(1_000, Number(process.env.REBUILD_POLL_MS) || 5_000);

let stopping = false;
process.on('SIGINT', () => {
  stopping = true;
});
process.on('SIGTERM', () => {
  stopping = true;
});

console.log(`[rebuild] api=${options.apiBase} out=${options.outDir} command=${options.command || 'none'}`);
do {
  try {
    const result = await processBatch(options);
    if (result.received > 0) console.log(`[rebuild] ${JSON.stringify(result)}`);
  } catch (error) {
    console.error(`[rebuild] ${error instanceof Error ? error.message : String(error)} — 다음 폴링에서 다시 시도`);
    if (once) process.exitCode = 1;
  }
  if (once || stopping) break;
  await new Promise((resolve) => setTimeout(resolve, pollMs));
} while (!stopping);
