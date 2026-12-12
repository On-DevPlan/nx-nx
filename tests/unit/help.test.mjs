// help 的**三级渐进披露**：默认只给下一层的入口。
//
// 守三件事：
//   1. 第一层不展开任何命令（否则又是一堵墙）；
//   2. 列表层用 brief（签名）而不是 usage —— 后者带 hint，会把表撑爆；
//   3. 单条层必须有参数/选项表，且 hint 只在这里展开一次。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  commandEntry,
  displayWidth,
  helpEntries,
  renderHelp,
} from '../../src/runtime/help.js';

const exec = promisify(execFile);
const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const CLI = join(ROOT, 'src', 'runtime', 'cli.ts');

const CMDS = [
  {
    id: 'template.list',
    module: 'template',
    cli: ['template', 'list'],
    summary: '列出所有可用模板',
  },
  {
    id: 'template.create',
    module: 'template',
    cli: ['template', 'create'],
    args: ['id'],
    openFlags: true,
    summary: '按模板生成项目',
    flags: { dir: { type: 'string', hint: '输出目录' }, 'dry-run': { type: 'boolean' } },
  },
  {
    id: 'sg.set',
    module: 'service-group',
    cli: ['sg', 'set'],
    args: ['id'],
    summary: '创建或整组更新服务组配置',
    flags: { config: { type: 'string', required: true, hint: '服务组配置 JSON' } },
  },
  {
    id: 'events',
    module: 'platform',
    cli: [['events'], ['watch']],
    summary: '变更通知流',
  },
];

const ENTRIES = CMDS.map((c) => commandEntry(c, { template: '模板', 'service-group': '服务组' }));

test('brief 只留必填 flag，可选开关收成 [选项]', () => {
  const byId = Object.fromEntries(ENTRIES.map((e) => [e.id, e.brief]));
  assert.equal(byId['template.create'], 'nx-nx template create <id> [选项]');
  // 必填 flag 必须出现在签名里：`[选项]` 会让人以为 --config 可省
  assert.equal(byId['sg.set'], 'nx-nx sg set <id> --config <config>');
});

test('第一层只给模块与入口，不展开命令表', () => {
  const text = renderHelp(ENTRIES, { overview: true });
  assert.match(text, /用法:/);
  assert.match(text, /模块:/);
  assert.match(text, /template\s+模板\s+2 条/);
  assert.match(text, /help --all/);
  // 只有「用法」与「上手」两处会出现命令，其余命令一律留到下一层
  const cmdLines = text.split('\n').filter((l) => l.trimStart().startsWith('nx-nx '));
  assert.ok(cmdLines.length <= 6, `概览展开了 ${cmdLines.length} 条命令`);
  assert.doesNotMatch(text, /nx-nx sg set/);
});

test('第一层的「条数」列按显示宽度对齐（CJK 算两格）', () => {
  assert.equal(displayWidth('模板'), 4);
  const text = renderHelp(ENTRIES, { overview: true });
  const rows = text.split('\n').filter((l) => /\d+ 条$/.test(l));
  assert.ok(rows.length >= 2);
  const heads = rows.map((l) => displayWidth(l.slice(0, l.search(/\d+ 条$/))));
  assert.equal(new Set(heads).size, 1, `列未对齐: ${rows.join(' | ')}`);
});

test('第二层是签名列表，hint 不在这里展开', () => {
  const text = renderHelp(helpEntries('template', ENTRIES));
  assert.match(text, /template · 模板（2 条）/);
  assert.match(text, /nx-nx template create <id> \[选项\]/);
  assert.doesNotMatch(text, /输出目录/);
  assert.match(text, /--help 看完整参数/);
});

test('第三层给参数与选项表，hint 在此展开一次', () => {
  const [entry] = helpEntries('template create', ENTRIES);
  const text = renderHelp([entry]);
  assert.match(text, /参数:/);
  assert.match(text, /<id>\s+必填/);
  assert.match(text, /选项:/);
  assert.match(text, /--dir <值>\s+输出目录/);
  assert.match(text, /--dry-run\s+开关/);
  assert.match(text, /数据驱动的额外选项/);
  assert.match(text, /向导: 缺参数时可 nx-nx template create --wizard/);
});

test('主题三种写法等价：模块 / 命令路径 / action id', () => {
  for (const topic of ['template create', 'template.create', ['template', 'create']]) {
    const hits = helpEntries(topic, ENTRIES);
    assert.equal(hits.length, 1, `主题 ${String(topic)} 未命中单条`);
    assert.equal(hits[0].id, 'template.create');
  }
});

test('只有可选开关的命令不指向导（没有必填项，问了也是空表单）', () => {
  const text = renderHelp(helpEntries('template list', ENTRIES));
  assert.doesNotMatch(text, /--wizard/);
});

test('别名也是命令的名字：help <别名> 命中同一条', () => {
  for (const topic of ['events', 'watch']) {
    const hits = helpEntries(topic, ENTRIES);
    assert.equal(hits.length, 1, `别名 ${topic} 未命中`);
    assert.equal(hits[0].id, 'events');
  }
});

test('未知主题报错但不退出：错误里带可用模块，code 是 NOT_FOUND', () => {
  assert.throws(
    () => helpEntries('nope', ENTRIES),
    (err) => /未知帮助主题: nope.*可用模块/.test(err.message) && err.code === 'NOT_FOUND',
  );
});

// ---- 真进程：接线（run 产出条目 → render 决定层级）----
async function run(args) {
  const { stdout } = await exec(process.execPath, ['--import', 'tsx', CLI, ...args], { cwd: ROOT });
  return stdout;
}

test('CLI: 无参数与 help 都落到概览', async () => {
  for (const args of [[], ['help']]) {
    const out = await run(args);
    assert.match(out, /模块:/, `args=${JSON.stringify(args)} 没走概览`);
    assert.doesNotMatch(out, /nx-nx sg set/);
  }
});

test('CLI: help <模块> 与 help --all 都可用', async () => {
  assert.match(await run(['help', 'template']), /template · 模板（\d+ 条）/);
  assert.match(await run(['help', '--all']), /全部命令（\d+ 条）/);
});

// `help` 与 `--help` 是同一件事的三个入口（顶层 / 组级 / 命令级）——
// 「参数记不住」的人往往先敲的是 --help，不能只认 help。
test('CLI: --help 与 help 同义（顶层 / 模块 / 单条）', async () => {
  // 顶层：`nx-nx --help` ≡ `nx-nx help`
  assert.match(await run(['--help']), /模块:/);
  // 模块：`nx-nx template --help` ≡ `nx-nx help template`
  assert.match(await run(['template', '--help']), /template · 模板（\d+ 条）/);
  // 单条：`nx-nx template create --help` ≡ `nx-nx help template create`
  assert.match(await run(['template', 'create', '--help']), /参数:[\s\S]*<id>\s+必填/);
});

test('CLI: <组> help 也是求助词（同 <组> --help）', async () => {
  assert.match(await run(['template', 'help']), /template · 模板（\d+ 条）/);
});

test('CLI: 位置参数的说明在单条详情里展开（与 flag 的 hint 同源）', async () => {
  // `help template create` 的 <id> 来自 args（无 desc 时只有必填），
  // 但 restArg 的 topic 带 desc——用它钉住「参数:」段的说明列。
  assert.match(await run(['help', '--help']), /\[topic\.\.\.\]\s+可选，可多个 · 模块名/);
});

// 三个入口互相组合时不能退化成「把入口词/flag 当主题」：
//   `help template --help` 的 help 是入口词，`--all` 与 `--help` 组合是全表范围。
test('CLI: 入口词与 --all 的组合仍落在正确层级', async () => {
  assert.match(await run(['help', 'template', '--help']), /template · 模板（\d+ 条）/);
  assert.match(await run(['--help', '--all']), /全部命令（\d+ 条）/);
  assert.match(await run(['template', '--help', '--all']), /全部命令（template 的全部 \d+ 条）/);
});

test('CLI: 未知主题是 NOT_FOUND 而不是 INTERNAL（agent 可按 code 分支）', async () => {
  const out = await run(['help', 'nope', '--json']).catch((err) => err.stdout);
  const payload = JSON.parse(out);
  assert.equal(payload.code, 'NOT_FOUND');
  assert.match(payload.error, /未知帮助主题: nope/);
});

// 不收位置参数的命令后面跟 help，只能是求助词（它没有「名字」可叫 help）；
// 收位置参数的命令（greet）里 help 仍是参数值。
test('CLI: 无位置参数的命令认末尾 help 为求助词', async () => {
  assert.match(await run(['version', 'help']), /nx-nx version/);
  assert.match(await run(['version', 'help']), /显示版本/);
});
