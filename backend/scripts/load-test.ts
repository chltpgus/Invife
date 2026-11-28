// 수동 부하 시험. CI 에서 돌리지 않는다. 의존성 없이 Node 20 의 fetch 만 쓴다.
//
//   npm run load:test -- --base http://localhost:8787 --duration 20 --concurrency 20
//   npm run load:test -- --scenario public --duration 30
//
// 시나리오(--scenario): public(GET /v1/invitations 와 /v1/invitations/{slug}), context(POST rsvp-context),
// rsvp(POST rsvp, 공용 초대장 채널), all(기본, 셋을 번갈아).
// 한도: rsvp-context 는 IP 당 분당 60, 공용 RSVP 는 IP·초대장 당 10분에 10 이다. 실제 한도로 시험하면 429 가 대부분이다.
// 서버 한도를 보려는 게 아니라 처리량·지연을 보려면 시험용 서버에 RATE_LIMIT_CONTEXT_PER_MINUTE 와
// RATE_LIMIT_PUBLIC_PER_10_MIN, RATE_LIMIT_PUBLIC_PER_HOUR 를 크게 올려 띄운다. 429 는 오류가 아니라 따로 센다.
// 5xx·네트워크 오류가 있거나 p95 가 --max-p95-ms(기본 없음)를 넘으면 종료 코드 1.
// rsvp 시나리오는 응답 행을 실제로 만든다. localhost 가 아니면 --allow-remote 없이는 멈춘다. 운영 DB 에 돌리지 않는다.

type Args = Record<string, string | boolean>;

function parseArgs(argv: string[]): Args {
  const args: Args = {};
  for (let i = 0; i < argv.length; i += 1) {
    const item = argv[i] ?? '';
    if (!item.startsWith('--')) continue;
    const key = item.slice(2);
    const next = argv[i + 1];
    if (next === undefined || next.startsWith('--')) args[key] = true;
    else {
      args[key] = next;
      i += 1;
    }
  }
  return args;
}

const args = parseArgs(process.argv.slice(2));
const base = String(args.base ?? process.env.LOAD_BASE_URL ?? 'http://localhost:8787').replace(/\/$/, '');
const duration = Math.max(1, Number(args.duration ?? 20));
const concurrency = Math.max(1, Number(args.concurrency ?? 10));
const scenario = String(args.scenario ?? 'all');
const maxP95 = args['max-p95-ms'] ? Number(args['max-p95-ms']) : null;
const isLocal = /^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/.test(base);

if (!['all', 'public', 'context', 'rsvp'].includes(scenario)) throw new Error('--scenario 는 all|public|context|rsvp');
if (!isLocal && !args['allow-remote']) {
  throw new Error(`${base} 는 로컬이 아닙니다. 부하 시험은 로컬·스테이징에서만 돌립니다(정말 필요하면 --allow-remote).`);
}

type Sample = { name: string; status: number; ms: number };
const samples: Sample[] = [];
let networkErrors = 0;
let counter = 0;

async function timed(name: string, url: string, init?: RequestInit): Promise<void> {
  const started = performance.now();
  try {
    const response = await fetch(url, init);
    await response.arrayBuffer();
    samples.push({ name, status: response.status, ms: performance.now() - started });
  } catch {
    networkErrors += 1;
  }
}

const json = { 'content-type': 'application/json' };

async function pickSlug(): Promise<string> {
  if (typeof args.slug === 'string') return args.slug;
  const response = await fetch(`${base}/v1/invitations`);
  const list = (await response.json()) as Array<{ slug: string }>;
  const slug = list[0]?.slug;
  if (!slug) throw new Error('발행된 초대장이 없습니다. `npm run seed:demo` 로 만들거나 --slug 를 주세요.');
  return slug;
}

const slug = await pickSlug();

const actions: Record<string, () => Promise<void>> = {
  public: async () => {
    counter += 1;
    if (counter % 2) await timed('GET /v1/invitations', `${base}/v1/invitations`);
    else await timed('GET /v1/invitations/{slug}', `${base}/v1/invitations/${slug}`);
  },
  context: () => timed('POST rsvp-context', `${base}/functions/v1/rsvp-context`, { method: 'POST', headers: json, body: JSON.stringify({ slug }) }),
  rsvp: () => {
    counter += 1;
    return timed('POST rsvp', `${base}/functions/v1/rsvp`, {
      method: 'POST',
      headers: json,
      body: JSON.stringify({ slug, channel: 'invite', name: `부하${counter}`, attending: true, companions: counter % 3 }),
    });
  },
};
const order = scenario === 'all' ? ['public', 'context', 'rsvp'] : [scenario];

const deadline = Date.now() + duration * 1000;
let turn = 0;
async function worker(): Promise<void> {
  while (Date.now() < deadline) {
    turn += 1;
    await actions[order[turn % order.length] ?? 'public']?.();
  }
}

console.log(`base=${base} slug=${slug} scenario=${scenario} duration=${duration}s concurrency=${concurrency}`);
const started = performance.now();
await Promise.all(Array.from({ length: concurrency }, worker));
const seconds = (performance.now() - started) / 1000;

function percentile(sorted: number[], p: number): number {
  if (sorted.length === 0) return 0;
  return sorted[Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1)] ?? 0;
}

let failed = networkErrors > 0;
console.log(`\n총 ${samples.length}건, ${(samples.length / seconds).toFixed(1)} req/s, 네트워크 오류 ${networkErrors}`);
for (const name of [...new Set(samples.map((sample) => sample.name))]) {
  const group = samples.filter((sample) => sample.name === name);
  const times = group.map((sample) => sample.ms).sort((a, b) => a - b);
  const byStatus: Record<string, number> = {};
  for (const sample of group) byStatus[sample.status] = (byStatus[sample.status] ?? 0) + 1;
  const serverErrors = group.filter((sample) => sample.status >= 500).length;
  const p95 = percentile(times, 95);
  if (serverErrors > 0 || (maxP95 !== null && p95 > maxP95)) failed = true;
  console.log(
    `${name.padEnd(28)} n=${group.length} p50=${percentile(times, 50).toFixed(1)}ms p95=${p95.toFixed(1)}ms p99=${percentile(times, 99).toFixed(1)}ms 상태=${JSON.stringify(byStatus)}`,
  );
}
const limited = samples.filter((sample) => sample.status === 429).length;
if (limited > 0) console.log(`\n429(속도 제한) ${limited}건. 오류로 세지 않는다. 처리량을 보려면 서버의 RATE_LIMIT_* 를 올려 다시 띄운다.`);
console.log(failed ? '\n실패: 5xx, 네트워크 오류 또는 p95 초과' : '\n통과');
process.exitCode = failed ? 1 : 0;

export {};
