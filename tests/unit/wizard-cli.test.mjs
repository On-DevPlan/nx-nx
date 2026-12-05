// 向导的**接线**：真进程、真 argv、非 TTY。
//
// 这里守的是三条对外契约：
//   1. 非交互环境绝不提问，只报缺哪些参数（agent 不会被挂死）；
//   2. 参数齐备的命令照跑（没问什么就不该拦）；
//   3. --json 与向导互斥，且错误仍是可解析的 JSON。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { existsSync } from 'node:fs';
import { PassThrough, Writable } from 'node:stream';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const exec = promisify(execFile);
const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const CLI = join(ROOT, 'src', 'runtime', 'cli.ts');

// CI 会启用 ANSI 颜色：提示语与查询词之间夹着颜色重置序列，
// 直接对原始输出做正则会让「看到提示后发按键」永远等不到。
const stripAnsi = (text) => text.replace(/\u001b\[[0-?]*[ -/]*[@-~]/g, '');

/** 跑真 CLI（tsx 直跑源码，不依赖 dist 构建）。 */
async function run(args) {
  try {
    const { stdout, stderr } = await exec(process.execPath, ['--import', 'tsx', CLI, ...args], { cwd: ROOT });
    return { code: 0, stdout, stderr };
  } catch (err) {
    return { code: err.code, stdout: err.stdout ?? '', stderr: err.stderr ?? '' };
  }
}

test('非 TTY：缺参时只报缺哪些，不提问', async () => {
  const r = await run(['template', 'create', '--wizard']);
  assert.equal(r.code, 1);
  assert.match(r.stderr, /需要交互式终端/);
  assert.match(r.stderr, /缺失参数: id/);
});

test('非 TTY：模板的动态选项也算进「缺哪些」（letters）', async () => {
  const r = await run(['template', 'create', 'server-cli-web', '--wizard']);
  assert.equal(r.code, 1);
  assert.match(r.stderr, /缺失参数: letters/);
});

test('参数齐备的命令在非 TTY 下照跑', async () => {
  const r = await run(['template', 'list', '--wizard']);
  assert.equal(r.code, 0);
  assert.match(r.stdout, /server-cli-web/);
});

test('--json 与向导互斥，且错误仍是可解析 JSON', async () => {
  const r = await run(['template', 'create', '--wizard', '--json']);
  assert.equal(r.code, 1);
  const payload = JSON.parse(r.stdout);
  assert.equal(payload.ok, false);
  assert.match(payload.error, /互斥/);
});

test('wizard 前缀需要目标命令', async () => {
  const r = await run(['wizard']);
  assert.equal(r.code, 1);
  assert.match(r.stderr, /需要一个目标命令/);
});

test('wizard 前缀与 --wizard 等价', async () => {
  const r = await run(['wizard', 'template', 'create']);
  assert.equal(r.code, 1);
  assert.match(r.stderr, /缺失参数: id/);
});

test('非 TTY 下缺参不指路（指路只在能交互时有意义）', async () => {
  const r = await run(['template', 'create']);
  assert.equal(r.code, 1);
  assert.doesNotMatch(r.stderr, /可交互补全/);
});

// ---- 真 TTY：走完 问参数 → 回看 → 只看命令 ----
//
// 只写**一个** TTY 用例：@clack/prompts 在模块加载期就抓住了当时的 process.stdout，
// 第二个用例会拿到上一个用例的死 stdout（提示渲染到没人看的地方，按键永远等不到）。
// 这条用例选「只看命令」，所以不会真的生成项目。
test('真 TTY：问必填项 → 回看 → 只看命令（不执行）', async () => {
  const realIn = process.stdin;
  const realOut = process.stdout;

  const fakeIn = new PassThrough();
  fakeIn.isTTY = true;
  fakeIn.setRawMode = () => fakeIn;
  fakeIn.setEncoding = () => fakeIn;

  const chunks = [];
  const fakeOut = new Writable({
    write(chunk, _enc, cb) {
      chunks.push(String(chunk));
      cb();
    },
  });
  fakeOut.isTTY = true;
  fakeOut.columns = 100;
  fakeOut.rows = 40;

  Object.defineProperty(process, 'stdin', { value: fakeIn, configurable: true });
  Object.defineProperty(process, 'stdout', { value: fakeOut, configurable: true });

  // 惰性导入：此刻 stdin/stdout 已是假 TTY，clack 才会认这个终端。
  const { runCli } = await import('../../src/runtime/cli.js');

  const steps = [
    { wait: /项目字母/, keys: 'zz\r' },
    // 菜单默认停在「执行」，按两下↓到「只看命令」
    { wait: /下一步？/, keys: '\u001b[B\u001b[B\r' },
  ];
  let step = 0;
  const poll = setInterval(() => {
    if (step >= steps.length) return;
    if (steps[step].wait.test(stripAnsi(chunks.join('')))) {
      fakeIn.write(steps[step].keys);
      step += 1;
    }
  }, 25);

  try {
    await Promise.race([runCli(['template', 'create', 'server-cli-web', '--wizard']), new Promise((r) => setTimeout(r, 20000))]);
  } finally {
    clearInterval(poll);
    fakeIn.destroy();
    Object.defineProperty(process, 'stdin', { value: realIn, configurable: true });
    Object.defineProperty(process, 'stdout', { value: realOut, configurable: true });
  }

  const text = stripAnsi(chunks.join(''));
  assert.match(text, /nx-nx 向导 · template create/, '应进入向导而不是直接报缺参');
  assert.match(text, /项目字母/, '模板的 letters 选项应被问到（动态字段）');
  assert.match(text, /参数确认/, '应出现回看面板');
  assert.match(text, /命令（未执行）/, '应打印命令而不执行');
  assert.match(text, /nx-nx template create server-cli-web --letters zz/, '生成的可复跑命令应带齐参数');
  assert.equal(existsSync(join(ROOT, 'nx-zz')), false, '只看命令不该落盘');
});
