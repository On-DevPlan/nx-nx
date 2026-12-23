// logo 撞色方案的三方一致性：template.json 的 scheme 枚举、logo-gen 的 SCHEMES、
// 面板预览的 SCHEME_PREVIEW 是同一份数据的三个落点。只改一处会让「面板选得到但生成
// 悄悄回落到 mars」或「生成支持但面板选不到」，所以在这里钉死。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { SCHEMES, DEFAULT_SCHEME, logoSvg, logoPng, generateAll } from '../../templates/server-cli-web/files/tools/logo-gen/index.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const TPL = join(ROOT, 'templates', 'server-cli-web');

function previewSchemes() {
  const src = readFileSync(join(ROOT, 'src', 'web', 'frontend', 'page', 'scaffold', 'logo-preview.tsx'), 'utf8');
  const re = /(\w+): \{ name: '([^']+)', bg: '(#[0-9A-Fa-f]{6})', fg: '(#[0-9A-Fa-f]{6})' \}/g;
  const out = {};
  for (const m of src.matchAll(re)) out[m[1]] = { name: m[2], bg: m[3], fg: m[4] };
  return out;
}

test('scheme 三方一致：template.json 枚举 = SCHEMES = 面板预览', () => {
  const meta = JSON.parse(readFileSync(join(TPL, 'template.json'), 'utf8'));
  const opt = meta.options.find((o) => o.name === 'scheme');
  assert.ok(opt, 'template.json 应有 scheme 选项');
  assert.deepEqual([...opt.values].sort(), Object.keys(SCHEMES).sort(), '枚举值应与 SCHEMES 键集合一致');
  assert.deepEqual(Object.keys(SCHEMES), opt.values, '顺序也保持一致，面板下拉顺序稳定');
  assert.deepEqual(previewSchemes(), SCHEMES, '面板预览的色值/中文名应与生成器逐字一致');
  assert.equal(opt.default, DEFAULT_SCHEME, '默认值应在 SCHEMES 里');
  assert.ok(DEFAULT_SCHEME in SCHEMES);
});

test('现代撞色至少 10 套，且背景色/前景色均不重复', () => {
  assert.ok(Object.keys(SCHEMES).length >= 17, `至少 17 套（7 经典 + 10 现代），实际 ${Object.keys(SCHEMES).length}`);
  const bgs = Object.values(SCHEMES).map((s) => s.bg.toLowerCase());
  const fgs = Object.values(SCHEMES).map((s) => s.fg.toLowerCase());
  assert.equal(new Set(bgs).size, bgs.length, '背景色不能重复');
  assert.equal(new Set(fgs).size, fgs.length, '前景色不能重复');
  const names = Object.values(SCHEMES).map((s) => s.name);
  assert.equal(new Set(names).size, names.length, '中文名不能重复');
});

test('每套撞色都能画出对应的 SVG 与 PNG（色值真实写进产物）', () => {
  for (const [key, s] of Object.entries(SCHEMES)) {
    const svg = logoSvg('nz', key);
    assert.match(svg, new RegExp(`fill="${s.bg}"`), `${key} SVG 应使用背景色 ${s.bg}`);
    assert.match(svg, new RegExp(`fill="${s.fg}"`), `${key} SVG 应使用前景色 ${s.fg}`);
    const png = logoPng('nz', key, { size: 32 });
    assert.ok(png.length > 60, `${key} 应产出 PNG`);
    assert.equal(png[1], 0x50, `${key} PNG 魔数正确`);
  }
});

test('generateAll 选用新撞色时产出全套文件，note 带方案名与色值', () => {
  const dir = mkdtempSync(join(tmpdir(), 'nxnx-logo-'));
  try {
    const r = generateAll(dir, 'zz', 'obsidian');
    assert.equal(r.files.length, 8);
    assert.match(r.note, /曜石黑/);
    assert.match(r.note, /#0B0F1A/);
    assert.match(r.note, /#CCFF00/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
