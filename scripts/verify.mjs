#!/usr/bin/env node
// 验证闸门：唯一入口 `npm run verify`。通过 exit 0；失败 exit 1 并逐项打印原因。
// 报告自带证据：每条失败都要带上期望值与实际值，因为 CI 的原始日志读不到。
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync, readdirSync, existsSync } from 'node:fs';
import { createHash } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const p = (...s) => path.join(ROOT, ...s);
const read = (rel) => readFileSync(p(rel), 'utf8');

// 手写清单永远追不上目录，所以这两个是「集合相等」断言的一头：多一个少一个都红。
const REGISTERED_WORKFLOWS = ['gate.yml'];
const REGISTERED_JOBS = ['attest', 'gate'];

// 耦合参数，改一个要重算另一个，见 AGENTS.md。
const MAX_STAMP_AGE_SEC = 600;
const AGENTS_MAX_LINES = 200;

// 拼出来的字面量：完整形态不能出现在本文件里，否则扫描器会扫到自己。
const STAMP_PLACEHOLDER = ['__BUILD', 'STAMP__'].join('_');
const SENTINEL = ['ghp', 'SENTINEL', 'DoNotCommit', 'A1b2C3d4E5f6'].join('_');
const CONTROL_NEEDLE = 'manifest.json';

const SKIP_DIRS = new Set(['.git', 'node_modules', 'dist']);

const checks = [];
const check = (id, fn, deps = []) => checks.push({ id, fn, deps });

function walk(dir, base = dir, out = []) {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const fp = path.join(dir, e.name);
    if (e.isDirectory()) walk(fp, base, out);
    else out.push(path.relative(base, fp).split(path.sep).join('/'));
  }
  return out.sort();
}

function textFiles() {
  const out = [];
  const rec = (dir) => {
    for (const e of readdirSync(dir, { withFileTypes: true })) {
      if (e.isDirectory()) {
        if (!SKIP_DIRS.has(e.name)) rec(path.join(dir, e.name));
        continue;
      }
      const rel = path.relative(ROOT, path.join(dir, e.name)).split(path.sep).join('/');
      if (/\.(m?js|json|md|ya?ml|css|html|sh)$/.test(rel)) out.push(rel);
    }
  };
  rec(ROOT);
  return out.sort();
}

// 「某段里有没有 X」必须先把注释剥掉再找：注释既会让扫描漏报，也会让它误报。
function stripComments(src) {
  return src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1');
}

function workflowFiles() {
  return readdirSync(p('.github/workflows')).filter((f) => /\.ya?ml$/.test(f)).sort();
}

function runBlocks(text) {
  const lines = text.split('\n');
  const blocks = [];
  for (let i = 0; i < lines.length; i++) {
    const m = lines[i].match(/^(\s*)run:\s*(.*)$/);
    if (!m) continue;
    const indent = m[1].length;
    const body = [];
    if (m[2].trim() && m[2].trim() !== '|') body.push(m[2]);
    for (let j = i + 1; j < lines.length; j++) {
      if (lines[j].trim() === '') { body.push(''); continue; }
      const ind = lines[j].match(/^\s*/)[0].length;
      if (ind <= indent) break;
      body.push(lines[j]);
    }
    blocks.push(body.join('\n'));
  }
  return blocks;
}

check('build:exit0', () => {
  const out = execFileSync(process.execPath, [p('scripts/build.mjs')], {
    cwd: ROOT,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const m = out.match(/build ok: (\d+) files/);
  if (!m) throw new Error(`构建输出里没有 "build ok"，实际输出尾部：\n${out.slice(-500)}`);
  if (Number(m[1]) < 1) throw new Error('构建声称只拷贝了 0 个文件');
  return `npm run build 退出码 0，输出 ${m[1]} 个文件`;
});

check('dist:index-content', () => {
  const html = read('dist/index.html');
  if (html.length === 0) throw new Error('dist/index.html 是空文件');
  const anchors = ['id="app"', 'id="label"', 'id="bump"', './app.js'];
  const missing = anchors.filter((a) => !html.includes(a));
  if (missing.length) throw new Error(`dist/index.html 缺锚点：${missing.join(', ')}`);
  return `${html.length} 字节，${anchors.length} 个锚点全部命中`;
}, ['build:exit0']);

check('dist:stamp-fresh', () => {
  const m = read('dist/index.html').match(/data-build="([^"]*)"/);
  if (!m) throw new Error('dist/index.html 上没有 data-build 属性');
  const t = Date.parse(m[1]);
  if (!Number.isFinite(t)) throw new Error(`data-build 不是时间戳：${JSON.stringify(m[1])}`);
  const age = Math.round((Date.now() - t) / 1000);
  if (age < -60 || age > MAX_STAMP_AGE_SEC) {
    throw new Error(`构建戳不是本次构建留下的：age=${age}s，上限 ${MAX_STAMP_AGE_SEC}s。这条守的是「读到一份上一次残留的 dist」`);
  }
  return `构建戳 ${m[1]}，实测 age ${age}s（上限 ${MAX_STAMP_AGE_SEC}s，这个上限是拍的）`;
}, ['build:exit0']);

check('dist:placeholder-consumed', () => {
  if (!read('src/index.html').includes(STAMP_PLACEHOLDER)) {
    throw new Error('正向对照失败：src/index.html 里压根没有占位符，这条断言在空扫');
  }
  const hits = walk(p('dist')).filter((f) => readFileSync(p('dist', f), 'utf8').includes(STAMP_PLACEHOLDER));
  if (hits.length) throw new Error(`dist 里还留着未替换的占位符：${hits.join(', ')}`);
  return '占位符在 src 里存在（正向对照），在 dist 里 0 命中';
}, ['build:exit0']);

check('manifest:equals-dist', () => {
  const manifest = JSON.parse(read('dist/manifest.json'));
  const listed = manifest.files.map((f) => f.path).sort();
  const actual = walk(p('dist')).filter((f) => f !== 'manifest.json');
  if (actual.length === 0) throw new Error('dist 是空的：集合相等在空集合上会免费通过');
  const unlisted = actual.filter((f) => !listed.includes(f));
  const ghost = listed.filter((f) => !actual.includes(f));
  if (unlisted.length || ghost.length) {
    throw new Error(`清单与 dist 不相等：未登记 [${unlisted.join(', ')}]，登记了却不存在 [${ghost.join(', ')}]`);
  }
  for (const f of manifest.files) {
    if (!/^[0-9a-f]{64}$/.test(f.sha256 || '')) throw new Error(`${f.path} 缺 sha256：不许降级成只比名字`);
    const real = createHash('sha256').update(readFileSync(p('dist', f.path))).digest('hex');
    if (real !== f.sha256) throw new Error(`${f.path} 摘要不符：清单 ${f.sha256.slice(0, 12)}，实际 ${real.slice(0, 12)}`);
  }
  return `${actual.length} 个文件集合相等，摘要逐个核对通过`;
}, ['build:exit0']);

check('manifest:equals-src', () => {
  const listed = JSON.parse(read('dist/manifest.json')).files.map((f) => f.path).sort();
  const src = walk(p('src'));
  if (src.length === 0) throw new Error('src 下没有文件');
  const missing = src.filter((f) => !listed.includes(f));
  const extra = listed.filter((f) => !src.includes(f));
  if (missing.length || extra.length) {
    throw new Error(`src 与清单不相等：src 有而清单没有 [${missing.join(', ')}]，清单有而 src 没有 [${extra.join(', ')}]`);
  }
  return `src ${src.length} 个文件全部登记`;
}, ['build:exit0']);

check('dist:asset-refs-resolve', () => {
  const html = read('dist/index.html');
  const refs = [...html.matchAll(/(?:href|src)="(\.\/[^"]+)"/g)].map((m) => m[1].slice(2));
  if (refs.length === 0) throw new Error('index.html 里没解析出任何本地资源引用（空集合守卫）');
  const brokenRefs = refs.filter((r) => !existsSync(p('dist', r)));
  if (brokenRefs.length) throw new Error(`被引用但 dist 里不存在：${brokenRefs.join(', ')}`);
  const imports = [...read('dist/app.js').matchAll(/from '(\.[^']+)'/g)].map((m) => m[1].slice(2));
  if (imports.length === 0) throw new Error('app.js 里没解析出任何相对 import（空集合守卫）');
  const brokenImports = imports.filter((i) => !existsSync(p('dist', i)));
  if (brokenImports.length) throw new Error(`import 指向 dist 里不存在的文件：${brokenImports.join(', ')}`);
  return `${refs.length} 个资源引用 + ${imports.length} 个 import 全部解析得到`;
}, ['build:exit0']);

check('core:behavior', async () => {
  const mod = await import(new URL('../src/core/counter.js', import.meta.url));
  const s0 = mod.initialState();
  const s3 = mod.bump(mod.bump(mod.bump(s0)));
  if (s3.count !== 3) throw new Error(`bump 三次后 count 期望 3，实际 ${s3.count}`);
  if (s0.count !== 0) throw new Error(`原状态被改了：期望 0，实际 ${s0.count}`);
  if (mod.label(s3) !== 'Clicks: 3') throw new Error(`label 期望 "Clicks: 3"，实际 ${JSON.stringify(mod.label(s3))}`);
  const a = mod.label(mod.bump(mod.initialState(), 7));
  const b = mod.label(mod.bump(mod.initialState(), 7));
  if (a !== b) throw new Error(`同样输入两次输出不同：${a} vs ${b}`);
  return '3 次 bump -> count 3 / label "Clicks: 3" / 原状态不变 / 同输入同输出';
});

check('core:no-io', () => {
  const raw = read('src/core/counter.js');
  const code = stripComments(raw);
  if (!code.includes('export function')) throw new Error('剥注释之后看不到 export function，剥过头了');
  if (code.length < raw.length * 0.4) throw new Error(`剥注释之后只剩 ${code.length}/${raw.length} 字节（不到四成），剥过头了`);
  const banned = ['document', 'window', 'fetch(', 'Date.now', 'Math.random', 'require(', 'node:'];
  const hits = banned.filter((b) => code.includes(b));
  if (hits.length) throw new Error(`纯核心里出现了 I/O 或非确定性：${hits.join(', ')}`);
  return `剥注释后 ${code.length}/${raw.length} 字节仍含 export（自证），${banned.length} 个禁用符号 0 命中`;
});

check('ci:tee-needs-pipefail', () => {
  let scanned = 0;
  let sawGateCommand = false;
  const bad = [];
  for (const wf of workflowFiles()) {
    for (const block of runBlocks(read(path.join('.github/workflows', wf)))) {
      scanned++;
      if (block.includes('scripts/verify.mjs')) sawGateCommand = true;
      if (block.includes('| tee') && !block.includes('pipefail')) {
        bad.push(`${wf} 里有一段用了 "| tee" 却没有 pipefail：闸门红了 job 照样绿`);
      }
    }
  }
  if (scanned === 0) throw new Error('一个 run 段都没解析出来，这条断言在空扫');
  if (!sawGateCommand) throw new Error('正向对照失败：解析出来的 run 段里找不到闸门命令，说明解析器没读到真东西');
  if (bad.length) throw new Error(bad.join(' / '));
  return `扫了 ${scanned} 个 run 段，正向对照命中，tee 无 pipefail 0 处`;
});

check('ci:workflows-enumerated', () => {
  const actual = workflowFiles();
  const registered = [...REGISTERED_WORKFLOWS].sort();
  if (actual.length === 0) throw new Error('没有任何 workflow 文件');
  if (JSON.stringify(actual) !== JSON.stringify(registered)) {
    throw new Error(`workflow 集合不等：实际 [${actual.join(', ')}]，已登记 [${registered.join(', ')}]。加了新 workflow 就要同时登记，否则它在扫描范围之外`);
  }
  return `${actual.length} 个 workflow，集合相等`;
});

check('ci:jobs-enumerated', () => {
  const text = read('.github/workflows/gate.yml');
  const idx = text.indexOf('\njobs:');
  if (idx < 0) throw new Error('gate.yml 里找不到 jobs:');
  const jobs = [...text.slice(idx).matchAll(/^  ([a-z][a-z0-9_-]*):$/gm)].map((m) => m[1]).sort();
  if (jobs.length === 0) throw new Error('没解析出任何 job（空扫）');
  const registered = [...REGISTERED_JOBS].sort();
  if (JSON.stringify(jobs) !== JSON.stringify(registered)) {
    throw new Error(`job 集合不等：实际 [${jobs.join(', ')}]，已登记 [${registered.join(', ')}]`);
  }
  return `job 集合相等：${jobs.join(', ')}`;
});

check('ci:marker-coupled', () => {
  const grab = (rel) => {
    const m = read(rel).match(/^MARKER='([^']+)'/m);
    if (!m) throw new Error(`${rel} 里没找到 MARKER 定义，这条断言抓不到东西`);
    return m[1];
  };
  const a = grab('scripts/report.sh');
  const b = grab('scripts/attest.sh');
  if (a !== b) {
    throw new Error(`两处 marker 不一致：report.sh ${JSON.stringify(a)} / attest.sh ${JSON.stringify(b)}。回写还在写，核对永远找不到，而这个失败是静默的`);
  }
  return `marker 两处逐字相同：${a}`;
});

check('docs:agents-line-limit', () => {
  const lines = read('AGENTS.md').split('\n').length;
  if (lines > AGENTS_MAX_LINES) {
    throw new Error(`AGENTS.md ${lines} 行，超过 ${AGENTS_MAX_LINES} 行上限。压措辞或把档案拆出去，不许调宽上限`);
  }
  return `AGENTS.md ${lines} 行 / 上限 ${AGENTS_MAX_LINES}`;
});

check('docs:agents-claude-identical', () => {
  const a = readFileSync(p('AGENTS.md'));
  const b = readFileSync(p('CLAUDE.md'));
  if (a.length === 0) throw new Error('AGENTS.md 是空文件');
  const ha = createHash('sha256').update(a).digest('hex');
  const hb = createHash('sha256').update(b).digest('hex');
  if (ha !== hb) throw new Error(`两份规矩文件不一致：AGENTS ${ha.slice(0, 12)} / CLAUDE ${hb.slice(0, 12)}`);
  return `逐字节相同（${a.length} 字节）`;
});

check('sec:no-sentinel-secret', () => {
  const files = textFiles();
  if (files.length === 0) throw new Error('扫描范围是空的');
  let control = 0;
  const hits = [];
  for (const f of files) {
    const t = readFileSync(p(f), 'utf8');
    if (t.includes(SENTINEL)) hits.push(f);
    if (t.includes(CONTROL_NEEDLE)) control++;
  }
  if (control === 0) throw new Error(`正向对照 0 命中：扫描器压根没读到内容（对照串 ${CONTROL_NEEDLE}）。这时候那个 0 说的是通道，不是世界`);
  if (hits.length) throw new Error(`哨兵密钥出现在：${hits.join(', ')}`);
  return `扫了 ${files.length} 个文本文件，哨兵 0 命中，正向对照 ${control} 命中`;
});

async function main() {
  const results = [];
  for (const c of checks) {
    const blocker = c.deps.find((d) => {
      const r = results.find((x) => x.id === d);
      return !r || r.status !== 'pass';
    });
    if (blocker) {
      results.push({ id: c.id, status: 'blocked', detail: `未验证：根因在前面那条 ${blocker}，先看它的证据` });
      continue;
    }
    try {
      const detail = await c.fn();
      results.push({ id: c.id, status: 'pass', detail: detail || 'ok' });
    } catch (e) {
      const sub = [e && e.stdout, e && e.stderr].filter(Boolean).map(String).join('\n').slice(-800);
      const msg = (e && e.message) || String(e);
      results.push({ id: c.id, status: 'fail', detail: sub ? `${msg}\n      子进程输出尾部：\n${sub}` : msg });
    }
  }

  const pass = results.filter((r) => r.status === 'pass').length;
  const blocked = results.filter((r) => r.status === 'blocked').length;
  const failed = results.length - pass - blocked;
  const ranAll = results.length === checks.length;

  const lines = [`verify gate | ${new Date().toISOString()}`, ''];
  for (const r of results) {
    const tag = r.status === 'pass' ? 'pass' : r.status === 'blocked' ? 'NOT VERIFIED' : 'FAIL';
    lines.push(`[${tag}] ${r.id} :: ${r.detail}`);
  }
  lines.push('');
  lines.push(
    ranAll
      ? `[pass] meta:all-checks-ran :: 登记 ${checks.length} 条，${results.length} 条都产生了结果（静默跳过守卫）`
      : `[FAIL] meta:all-checks-ran :: 登记 ${checks.length} 条，只有 ${results.length} 条产生了结果`
  );
  lines.push(`结果：${pass}/${checks.length} 通过，${failed} 失败，${blocked} 未验证`);

  const text = lines.join('\n') + '\n';
  // 日志由脚本自己写，不在 workflow 里用管道 tee（管道会吃掉退出码）。
  writeFileSync(p('verify.log'), text);
  process.stdout.write(text);
  process.exit(failed + blocked > 0 || !ranAll ? 1 : 0);
}

main();
