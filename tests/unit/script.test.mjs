// 内置脚本域的单元测试：别名模块、脚本清单、脚本执行。
// 经 tsx 跑 src；脚本一律写到临时目录，绝不碰真实目录。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { aliasesPath, listScripts, resolveScript } from '../../src/core/script/paths.js';
import {
  aliases,
  createScript,
  deleteScript,
  flagTokens,
  queryScripts,
  readScript,
  restoreScript,
  runScript,
  saveScript,
  scripts,
} from '../../src/core/script/service.js';

function tmp() {
  return mkdtempSync(join(tmpdir(), 'nxnx-script-'));
}

test('别名清单与实现一一对应（installAliases 不抛错就是过了）', async () => {
  const mod = await import(pathToFileURL(aliasesPath()).href);
  const list = await aliases();
  assert.ok(list.length >= 20, `别名太少: ${list.length}`);
  // installAliases 会校验「清单里的每个名字都有实现、实现都在清单里」
  const target = {};
  mod.installAliases(target);
  for (const a of list) {
    assert.equal(typeof target[a.name], 'function', `别名 ${a.name} 没挂上`);
  }
  // 清单必须覆盖几个必备原语
  for (const must of ['readText', 'writeText', 'walk', 'run', 'sh', 'log', 'parseArgs']) {
    assert.ok(list.some((a) => a.name === must), `缺必备别名: ${must}`);
  }
});

test('别名清单里的每一项都有分组与说明（人读文档不能空着）', async () => {
  for (const a of await aliases()) {
    assert.ok(a.group, `别名 ${a.name} 没有分组`);
    assert.ok(a.desc, `别名 ${a.name} 没有说明`);
  }
});

test('别名清单没有重复项（同一个函数只登记一次）', async () => {
  const list = await aliases();
  const seen = new Set();
  for (const a of list) {
    assert.ok(!seen.has(a.name), `别名 ${a.name} 重复登记`);
    seen.add(a.name);
  }
});

test('内置脚本清单至少含 sync-nx-skills，且带用法', () => {
  const list = scripts();
  const s = list.find((x) => x.name === 'sync-nx-skills');
  assert.ok(s, '缺 sync-nx-skills');
  assert.ok(s.description.includes('skill'), '说明没提 skill');
  assert.ok(s.usage.includes('--root'), '用法没写 --root');
});

test('listScripts 与 scripts() 一致（core 内外两套入口同一真相）', () => {
  assert.deepEqual(
    listScripts().map((s) => s.name),
    scripts().map((s) => s.name),
  );
});

test('resolveScript：内置名可解析，未知名报 NOT_FOUND', () => {
  assert.equal(resolveScript('sync-nx-skills').name, 'sync-nx-skills');
  assert.throws(() => resolveScript('no-such-script-xyz'), (err) => {
    assert.equal(err.code, 'NOT_FOUND');
    return true;
  });
});

test('runScript：脚本里的内置全局函数可用（裸名调用）', async () => {
  const dir = tmp();
  const file = join(dir, 'demo.mjs');
  writeFileSync(
    file,
    [
      "import { installAliases } from '" + pathToFileURL(aliasesPath()).href + "';",
      'installAliases(globalThis);',
      "log('值=' + (1 + 1));",
      "const r = run(process.execPath, ['-e', 'console.log(42)']);",
      "log('子进程=' + r.stdout.trim());",
    ].join('\n'),
  );
  const r = await runScript(file);
  assert.equal(r.code, 0, r.stderr);
  assert.match(r.stdout, /值=2/);
  assert.match(r.stdout, /子进程=42/);
});

test('runScript：脚本非零退出码如实带回', async () => {
  const dir = tmp();
  const file = join(dir, 'boom.mjs');
  writeFileSync(file, "process.exit(3);\n");
  const r = await runScript(file);
  assert.equal(r.code, 3);
});

// ---- 共享函数面板：堆快照 + 隐藏测试案例 ----
//
// 这两条是共享面板的运行时契约（面板装载后自动跑、产出什么要能看见），
// 之前只有文档、没有实现，也没有测试盯着——所以钉在这里。

function sharedPanelCase() {
  const dir = tmp();
  const panel = join(dir, 'demo.shared.mjs');
  const script = join(dir, 'client.mjs');
  writeFileSync(
    panel,
    [
      "export const PANEL_TOKEN = 'tok_abc123';",
      'export function panelHelper() { return 1; }',
      "globalThis.PANEL_OBJ = { doThing: function doThing() { return 2; } };",
      'globalThis.PANEL_CACHE = new Map([["k", "v"]]);',
      'globalThis.__tests = {',
      "  'token 非空': () => PANEL_TOKEN.length > 3,",
      "  'helper 是函数': () => typeof panelHelper === 'function',",
      "  '故意失败': () => false,",
      '};',
    ].join('\n'),
  );
  writeFileSync(script, "log('client ran');\n");
  return { dir, panel, script };
}

test('共享面板：装载后自动执行隐藏用例（失败只告警，不阻断业务脚本）', async () => {
  const { dir, panel, script } = sharedPanelCase();
  try {
    const r = await runScript(script, { shared: panel });
    assert.equal(r.code, 0, r.stderr);
    // 业务脚本照常跑完——面板用例坏了不该拖垮它
    assert.match(r.stdout, /client ran/);
    // 通过的用例不出声，失败的用例要在 stderr 里点名
    assert.match(r.stderr, /隐藏用例失败: 故意失败/);
    assert.match(r.stderr, /隐藏用例 2\/3 通过/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('共享面板：堆快照覆盖具名导出，且非 JSON 可表示的值只报类型', async () => {
  const { dir, panel, script } = sharedPanelCase();
  try {
    const r = await runScript(script, { shared: panel });
    assert.equal(r.code, 0, r.stderr);
    // 模块具名导出（export const / export function）要进快照
    assert.match(r.stdout, /PANEL_TOKEN: "tok_abc123"/);
    assert.match(r.stdout, /panelHelper: \[function panelHelper\]/);
    // 对象的函数成员要展开——JSON.stringify 会把它们全抹成 {}
    assert.match(r.stdout, /PANEL_OBJ: \{ doThing: \[function doThing\] \}/);
    // Map 报类型与条数，而不是误导性的 {}
    assert.match(r.stdout, /PANEL_CACHE: \[Map · 1 项\]/);
    assert.doesNotMatch(r.stdout, /PANEL_CACHE: \{\}/);
    // 隐藏用例本身不进快照
    assert.doesNotMatch(r.stdout, /__tests:/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('flagTokens：布尔不带值，字符串用等号连写（值里的空格不会散成两个 token）', () => {
  assert.deepEqual(flagTokens({ force: true, root: 'D:\\a b', off: false, n: 3 }), [
    '--force',
    '--root=D:\\a b',
    '--n=3',
  ]);
});

test('脚本编辑器：读/存/新建/删除 + manifest 同步 + 回收箱恢复（目录隔离）', () => {
  const dir = tmp();
  const home = tmp();
  const prev = process.env.NX_NX_SCRIPTS;
  const prevHome = process.env.NX_NX_HOME;
  process.env.NX_NX_SCRIPTS = dir;
  process.env.NX_NX_HOME = home;
  try {
    writeFileSync(
      join(dir, 'manifest.json'),
      JSON.stringify({
        scripts: [
          { name: 'demo', description: '演示' },
          { name: 'ghost', description: '磁盘上不存在' },
        ],
      }),
    );
    writeFileSync(join(dir, 'demo.mjs'), "log('old');\n");

    assert.deepEqual(scripts().map((s) => s.name), ['demo'], '幽灵 manifest 条目不列出');
    assert.equal(readScript('demo').content, "log('old');\n");

    saveScript('demo', "log('new');\n");
    assert.equal(readFileSync(join(dir, 'demo.mjs'), 'utf8'), "log('new');\n");

    const created = createScript({ name: 'new-one', description: '新脚本' });
    assert.equal(created.name, 'new-one');
    assert.ok(existsSync(join(dir, 'new-one.mjs')));
    assert.match(readScript('new-one').content, /hello from new-one/);
    const manifest = JSON.parse(readFileSync(join(dir, 'manifest.json'), 'utf8'));
    assert.ok(manifest.scripts.some((s) => s.name === 'new-one' && s.description === '新脚本'));

    assert.throws(() => createScript({ name: 'new-one' }), (err) => {
      assert.equal(err.code, 'CONFLICT');
      return true;
    });

    // 删除 = 移入回收箱（可撤销）；返回回收箱 id 与路径
    const removed = deleteScript('new-one');
    assert.equal(existsSync(join(dir, 'new-one.mjs')), false);
    assert.ok(existsSync(removed.trash), '回收箱记录应当落盘');
    assert.ok(removed.trashId);
    const after = JSON.parse(readFileSync(join(dir, 'manifest.json'), 'utf8'));
    assert.ok(!after.scripts.some((s) => s.name === 'new-one'));

    // 恢复：源码与 manifest 条目一起回来，回收箱记录被消费
    const restored = restoreScript({ trash: removed.trashId });
    assert.equal(restored.name, 'new-one');
    assert.ok(existsSync(join(dir, 'new-one.mjs')));
    assert.equal(existsSync(removed.trash), false);
    const restoredManifest = JSON.parse(readFileSync(join(dir, 'manifest.json'), 'utf8'));
    assert.ok(restoredManifest.scripts.some((s) => s.name === 'new-one' && s.description === '新脚本'));

    // 目标已存在时恢复被拒绝（不覆盖）
    deleteScript('new-one');
    writeFileSync(join(dir, 'new-one.mjs'), '// 占位\n');
    assert.throws(
      () => restoreScript({ name: 'new-one' }),
      (err) => {
        assert.equal(err.code, 'CONFLICT');
        return true;
      },
    );
  } finally {
    if (prev === undefined) delete process.env.NX_NX_SCRIPTS;
    else process.env.NX_NX_SCRIPTS = prev;
    if (prevHome === undefined) delete process.env.NX_NX_HOME;
    else process.env.NX_NX_HOME = prevHome;
    rmSync(dir, { recursive: true, force: true });
    rmSync(home, { recursive: true, force: true });
  }
});

test('脚本列表：关键字过滤 + 游标分页（默认不分页保持 CLI 行为）', () => {
  const dir = tmp();
  const prev = process.env.NX_NX_SCRIPTS;
  process.env.NX_NX_SCRIPTS = dir;
  try {
    writeFileSync(
      join(dir, 'manifest.json'),
      JSON.stringify({
        scripts: [
          { name: 'alpha', description: '第一个' },
          { name: 'beta', description: '第二个' },
          { name: 'gamma', description: '第三个' },
        ],
      }),
    );
    for (const n of ['alpha', 'beta', 'gamma']) writeFileSync(join(dir, `${n}.mjs`), '// x\n');

    const all = queryScripts({});
    assert.deepEqual(all.items.map((s) => s.name), ['alpha', 'beta', 'gamma']);
    assert.equal(all.total, 3);
    assert.equal(all.nextCursor, undefined);

    const filtered = queryScripts({ q: '二' });
    assert.deepEqual(filtered.items.map((s) => s.name), ['beta']);
    assert.equal(filtered.total, 1);

    const first = queryScripts({ limit: 2 });
    assert.deepEqual(first.items.map((s) => s.name), ['alpha', 'beta']);
    assert.equal(first.total, 3);
    assert.ok(first.nextCursor);

    const second = queryScripts({ limit: 2, cursor: first.nextCursor });
    assert.deepEqual(second.items.map((s) => s.name), ['gamma']);
    assert.equal(second.nextCursor, undefined);
  } finally {
    if (prev === undefined) delete process.env.NX_NX_SCRIPTS;
    else process.env.NX_NX_SCRIPTS = prev;
    rmSync(dir, { recursive: true, force: true });
  }
});

test('脚本编辑器：拒绝路径穿越与内置文件', () => {
  const dir = tmp();
  const prev = process.env.NX_NX_SCRIPTS;
  process.env.NX_NX_SCRIPTS = dir;
  try {
    for (const name of ['../evil', 'a/b', 'a\\b', '_runner', 'aliases', 'manifest']) {
      assert.throws(
        () => readScript(name),
        (err) => {
          assert.equal(err.code, 'INVALID_INPUT');
          return true;
        },
        `应拒绝脚本名: ${name}`,
      );
    }
    assert.throws(() => createScript({ name: '..' }), (err) => {
      assert.equal(err.code, 'INVALID_INPUT');
      return true;
    });
  } finally {
    if (prev === undefined) delete process.env.NX_NX_SCRIPTS;
    else process.env.NX_NX_SCRIPTS = prev;
    rmSync(dir, { recursive: true, force: true });
  }
});
