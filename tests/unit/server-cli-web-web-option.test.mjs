// server-cli-web 的 `web` 开关：带前端 / 不带前端两形态的产物回归。
//
// 这个开关横跨三层，任何一层漏了都是「看着生成成功、跑起来才发现缺文件」：
//   1. template.json 的选项（默认 true，关掉用 --no-web / --web=false）
//   2. hooks.skipFiles（整棵前端树 + 只服务前端的脚本/配置/用例）
//   3. 条件块 {{#if web}}（package.json 的依赖与脚本、文档、静态兜底页）
// 所以这里不只断言「文件少了」，还断言 package.json 仍然合法、脚本不再指向
// 已经不存在的 vite，nextSteps 不再教用户去点面板。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { create, preview } from '../../src/modules/template/service.js';
import { collectOptions } from '../../src/modules/template/options.js';

const exec = promisify(execFile);
const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
// 直接跑 TS 源码（bin/nx-nx.mjs 走 dist/，单测里不该依赖「先跑过 build」）
const CLI = join(ROOT, 'src', 'runtime', 'cli.ts');

function tmp() {
  return mkdtempSync(join(tmpdir(), 'nxnx-web-'));
}

test('默认（web 未给）仍然生成前端：选项默认值是 true，不是「未声明就是 false」', async () => {
  const cwd = tmp();
  try {
    const r = await create({ id: 'server-cli-web', options: { letters: 'zz' }, cwd, dryRun: true });
    assert.equal(r.vars.web, true, 'web 缺省必须是 true（模板声明了 default: true）');
    for (const f of ['vite.config.ts', 'tsconfig.web.json', 'scripts/dev.mjs']) {
      assert.ok(r.files.includes(f), `默认形态应包含 ${f}`);
    }
    assert.ok(r.files.some((f) => f.startsWith('src/web/frontend/')), '默认形态应包含前端树');
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
});

test('web=false：整棵前端与只服务前端的文件都不生成，后端/CLI/测试照旧', async () => {
  const cwd = tmp();
  try {
    const r = await create({ id: 'server-cli-web', options: { letters: 'zz', web: false }, cwd });
    assert.equal(r.status, 'ok');

    const gone = [
      'src/web',
      'vite.config.ts',
      'tsconfig.web.json',
      'scripts/dev.mjs',
      'scripts/gen-api-client.mjs',
      'tools/logo-gen',
      'tests/unit/nav-model.test.mjs',
      'tests/unit/routes.test.mjs',
      'tests/unit/api-client.test.mjs',
      'tests/unit/registry.test.mjs',
      '.claude/skills/dev-zz/references/A01-加一个页面.md',
    ];
    for (const p of gone) {
      assert.ok(!existsSync(join(cwd, 'nx-zz', p)), `web=false 不该生成 ${p}`);
      assert.ok(!r.files.some((f) => f === p || f.startsWith(p + '/')), `清单里也不该有 ${p}`);
    }

    const kept = [
      'package.json',
      'tsconfig.node.json',
      'eslint.config.js',
      'bin/zz.mjs',
      'src/runtime/server.ts',
      'src/runtime/cli.ts',
      'src/modules/home/actions/health.ts',
      'tests/smoke.mjs',
      'tests/unit/action-registry.test.mjs',
      'scripts/gen-actions.mjs',
      'scripts/check-lines.mjs',
      'assets/nx-zz/SKILL.md',
      '.claude/skills/dev-zz/references/A02-加一个 action.md',
    ];
    for (const p of kept) {
      assert.ok(existsSync(join(cwd, 'nx-zz', p)), `web=false 仍然要生成 ${p}`);
    }
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
});

test('web=false：package.json 仍然合法，且不再依赖 React / vite，脚本不再调用它们', async () => {
  const cwd = tmp();
  try {
    await create({ id: 'server-cli-web', options: { letters: 'zz', web: false }, cwd });
    const pkg = JSON.parse(readFileSync(join(cwd, 'nx-zz', 'package.json'), 'utf8'));

    assert.deepEqual(Object.keys(pkg.dependencies), ['zod'], '仅剩 zod');
    for (const dep of ['vite', '@vitejs/plugin-react', '@types/react', '@types/react-dom']) {
      assert.ok(!(dep in pkg.devDependencies), `devDependencies 不该有 ${dep}`);
    }
    assert.ok('eslint' in pkg.devDependencies && 'tsx' in pkg.devDependencies, '通用工具链保留');

    const scriptText = Object.values(pkg.scripts).join(' ');
    assert.doesNotMatch(scriptText, /vite|gen:api/, '脚本里不能再出现 vite / gen:api');
    assert.match(pkg.scripts.build, /tsc -b tsconfig\.node\.json$/);
    assert.match(pkg.scripts.typecheck, /tsc -b tsconfig\.node\.json$/);
    assert.match(pkg.scripts.dev, /src\/runtime\/cli\.ts serve/);
    assert.equal(pkg.scripts['gen:api'], undefined, 'gen:api 只服务前端，应整条消失');
    assert.doesNotMatch(JSON.stringify(pkg), /\{\{[#/]?/, '不能把模板标记漏进产物');
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
});

test('web=false：静态兜底页顶掉 404，注释/文档不再提面板', async () => {
  const cwd = tmp();
  try {
    await create({ id: 'server-cli-web', options: { letters: 'zz', web: false }, cwd });
    const server = readFileSync(join(cwd, 'nx-zz', 'src/runtime/server.ts'), 'utf8');
    assert.match(server, /NO_UI_HTML/, '没有前端时根路径要给说明页');
    assert.match(server, /web=false/, '说明页要讲清为什么没有界面');
    assert.doesNotMatch(server, /\{\{[#/]/, '条件块必须已被渲染掉');

    const dev = readFileSync(join(cwd, 'nx-zz', '.claude/skills/dev-zz/SKILL.md'), 'utf8');
    assert.doesNotMatch(dev, /A01/, '没前端就不该留「加一个页面」的指引');
    assert.doesNotMatch(dev, /src\/web\/frontend/, '代码地图不该指已经不存在的目录');
    assert.match(dev, /不起 vite/, 'pnpm dev 的说明要改口');

    const settings = readFileSync(join(cwd, 'nx-zz/src/modules/home/settings.ts'), 'utf8');
    assert.doesNotMatch(settings, /前端路由树/, 'setting 输出不该提前端路由树');
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
});

test('preview 与 create 用同一份跳过清单：预览看到的文件就是最终产物', async () => {
  const cwd = tmp();
  try {
    const p = await preview({ id: 'server-cli-web', options: { letters: 'zz', web: false } });
    const created = await create({ id: 'server-cli-web', options: { letters: 'zz', web: false }, cwd, dryRun: true });
    assert.deepEqual(created.files.slice().sort(), p.files.slice().sort());
    assert.ok(!p.files.some((f) => f.startsWith('src/web/')), '预览也不该列出前端文件');
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
});

test('nextSteps 按开关裁剪：没有前端就不教用户去点面板', async () => {
  const cwd = tmp();
  try {
    const noWeb = await create({ id: 'server-cli-web', options: { letters: 'zz', web: false }, cwd, dryRun: true });
    const withWeb = await create({ id: 'server-cli-web', options: { letters: 'zz', web: true }, cwd: cwd, dryRun: true });
    assert.ok(withWeb.nextSteps.some((s) => s.includes('面板左栏')));
    assert.ok(!noWeb.nextSteps.some((s) => s.includes('面板')), '没前端时不该出现面板提示');
    assert.ok(noWeb.nextSteps.every((s) => s.trim() !== ''), '被整条裁空的下一步不应留下空行');
    assert.ok(noWeb.nextSteps.some((s) => s.includes('pnpm dev')));
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
});

test('collectOptions：--no-web 归一成 web=false，显式 --web=… 优先', () => {
  const opts = [
    { name: 'letters', type: 'letters' },
    { name: 'web', type: 'boolean', default: true },
  ];
  assert.deepEqual(collectOptions({ letters: 'zz', 'no-web': true }, opts), { letters: 'zz', web: false });
  assert.deepEqual(collectOptions({ letters: 'zz', web: 'false', 'no-web': true }, opts), {
    letters: 'zz',
    web: 'false',
  });
  assert.deepEqual(collectOptions({ letters: 'zz' }, opts), { letters: 'zz' });
});

test('CLI 端到端：--no-web 真的少生成一批文件（与默认形态对比）', async () => {
  // dry-run 不落盘，所以 cwd 留在仓库根（`--import tsx` 要从仓库的 node_modules 解析），
  // 输出目录用 --dir 指到临时目录，只为让默认值不落在仓库里。
  const cwd = tmp();
  try {
    const run = async (extra) => {
      const { stdout } = await exec(
        process.execPath,
        ['--import', 'tsx', CLI, 'template', 'create', 'server-cli-web', '--letters', 'zz', '--dir', join(cwd, 'nx-zz'), ...extra, '--json'],
        { cwd: ROOT },
      );
      return JSON.parse(stdout);
    };
    const withWeb = await run(['--dry-run']);
    const noWeb = await run(['--dry-run', '--no-web']);
    assert.ok(noWeb.count < withWeb.count, `--no-web 应少于默认（${noWeb.count} vs ${withWeb.count}）`);
    assert.ok(withWeb.files.some((f) => f.startsWith('src/web/frontend/')));
    assert.ok(!noWeb.files.some((f) => f.startsWith('src/web/')));
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
});