#!/usr/bin/env node
// 构建：把 src/ 原样搬到 dist/，把 HTML 里的占位符换成本次构建时间戳，并生成带摘要的清单。
// 清单存在的意义是让闸门可以做「集合相等 + 逐个摘要」两种断言，而不是只看文件在不在。
import { readFileSync, writeFileSync, mkdirSync, rmSync, readdirSync } from 'node:fs';
import { createHash } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SRC = path.join(ROOT, 'src');
const DIST = path.join(ROOT, 'dist');
const PLACEHOLDER = ['__BUILD', 'STAMP__'].join('_');

function walk(dir, base = dir, out = []) {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const fp = path.join(dir, e.name);
    if (e.isDirectory()) walk(fp, base, out);
    else out.push(path.relative(base, fp).split(path.sep).join('/'));
  }
  return out.sort();
}

rmSync(DIST, { recursive: true, force: true });

const files = walk(SRC);
if (files.length === 0) {
  console.error('src/ 下没有任何文件，构建没有意义');
  process.exit(1);
}

const builtAt = new Date().toISOString();
const manifest = { builtAt, files: [] };

for (const rel of files) {
  const raw = readFileSync(path.join(SRC, rel));
  let content = raw;
  if (rel.endsWith('.html')) {
    const text = raw.toString('utf8');
    if (!text.includes(PLACEHOLDER)) {
      console.error(`${rel} 里没有构建戳占位符，注入这一步会静默变成空操作`);
      process.exit(1);
    }
    content = Buffer.from(text.split(PLACEHOLDER).join(builtAt), 'utf8');
  }
  const dest = path.join(DIST, rel);
  mkdirSync(path.dirname(dest), { recursive: true });
  writeFileSync(dest, content);
  manifest.files.push({
    path: rel,
    bytes: content.length,
    sha256: createHash('sha256').update(content).digest('hex'),
  });
}

writeFileSync(path.join(DIST, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n');
console.log(`build ok: ${manifest.files.length} files -> dist/ (builtAt ${builtAt})`);
