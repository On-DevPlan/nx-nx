// 向导的**流程**：问什么 → 回看 → 修改/执行/只看命令/取消。
//
// 用假 prompts 跑真流程：真交互要 TTY，CI 里没有；而「问了几次、问了谁、
// 最后拼出什么 token」这些才是要守的东西。假实现还让「非交互时一次都没问」
// 变成可断言的事实，而不是靠超时失败。
import { test } from 'node:test';
import assert from 'node:assert/strict';

const { resolveWithWizard } = await import('../../src/runtime/wizard/index.js');
const { optionFields } = await import('../../src/runtime/fields.js');

const CANCEL = Symbol('cancel');

/** 按脚本逐题作答；答案用完即报错（漏问/多问都会暴露）。 */
function fakePrompts(answers) {
  const calls = [];
  const queue = [...answers];
  const next = () => {
    if (!queue.length) throw new Error('假 prompts 的答案用完了——向导问的题比预期多');
    return queue.shift();
  };
  return {
    calls,
    text: async (o) => (calls.push(['text', o.message]), next()),
    select: async (o) => (calls.push(['select', o.message, o.options.map((x) => x.value)]), next()),
    confirm: async (o) => (calls.push(['confirm', o.message]), next()),
    isCancel: (v) => v === CANCEL,
    intro: (m) => calls.push(['intro', m]),
    outro: (m) => calls.push(['outro', m]),
    note: (m, t) => calls.push(['note', t]),
  };
}

const cmd = {
  id: 'demo.create',
  cli: ['demo', 'create'],
  args: ['id'],
  flags: { letters: { type: 'string', required: true, hint: '1~5 位小写字母' } },
};

test('只问缺的：命令行给了 id 就不再问 id', async () => {
  const p = fakePrompts(['zz', 'run']);
  const outcome = await resolveWithWizard(cmd, ['server-cli-web'], p);

  assert.equal(outcome.status, 'resolved');
  assert.deepEqual(outcome.tokens, ['server-cli-web', '--letters', 'zz']);
  const asked = p.calls.filter((c) => c[0] === 'text').map((c) => c[1]);
  assert.equal(asked.length, 1);
  assert.match(asked[0], /letters/);
});

test('参数齐备且无动态字段：一次都不问，直接出 token', async () => {
  const p = fakePrompts([]);
  const outcome = await resolveWithWizard(cmd, ['server-cli-web', '--letters', 'zz'], p);
  assert.equal(outcome.status, 'resolved');
  assert.deepEqual(outcome.tokens, ['server-cli-web', '--letters', 'zz']);
  assert.equal(p.calls.length, 0);
});

test('只看命令：不执行，status 是 print-only', async () => {
  const p = fakePrompts(['zz', 'print']);
  const outcome = await resolveWithWizard(cmd, ['server-cli-web'], p);
  assert.equal(outcome.status, 'print-only');
  assert.deepEqual(outcome.tokens, ['server-cli-web', '--letters', 'zz']);
  assert.ok(p.calls.some((c) => c[0] === 'outro' && /未执行/.test(c[1])));
});

test('修改某项：改完再执行，token 用改后的值', async () => {
  const p = fakePrompts(['zz', 'edit', 'letters', 'aa', 'run']);
  const outcome = await resolveWithWizard(cmd, ['server-cli-web'], p);
  assert.equal(outcome.status, 'resolved');
  assert.deepEqual(outcome.tokens, ['server-cli-web', '--letters', 'aa']);
});

test('取消：status 是 cancelled，不产出 token', async () => {
  const p = fakePrompts([CANCEL]);
  const outcome = await resolveWithWizard(cmd, ['server-cli-web'], p);
  assert.equal(outcome.status, 'cancelled');
  assert.deepEqual(outcome.tokens, []);
});

test('动态字段：先问静态（id），再按选中的模板问选项', async () => {
  const dynamic = {
    id: 'template.create',
    cli: ['template', 'create'],
    args: ['id'],
    flags: {},
    wizard: {
      fields: async (ctx) => {
        // 只在这个模板下才有 letters —— 证明拿到的是「已解析出的 id」
        assert.equal(ctx.id, 'server-cli-web');
        return optionFields([{ name: 'letters', type: 'letters', label: '项目字母', required: true }]);
      },
    },
  };
  const p = fakePrompts(['server-cli-web', 'zz', 'run']);
  const outcome = await resolveWithWizard(dynamic, [], p);
  assert.equal(outcome.status, 'resolved');
  assert.deepEqual(outcome.tokens, ['server-cli-web', '--letters', 'zz']);
  const asked = p.calls.filter((c) => c[0] === 'text').map((c) => c[1]);
  // 顺序是硬要求：先 id（静态），再项目字母（动态）——倒过来取不到模板选项。
  assert.equal(asked.length, 2);
  assert.equal(asked[0], 'id');
  assert.match(asked[1], /项目字母/);
});
