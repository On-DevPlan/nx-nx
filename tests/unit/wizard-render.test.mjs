// 向导的「怎么拼命令」：回看面板 + 可复跑 token。
//
// 最要紧的一条是**回读保真**：拼出来的 token 必须能被同一个扫描器解回同样的值。
// 不满足这条，屏幕上显示的「等价命令」粘回终端就会跑出另一个结果——比不给还糟。
import { test } from 'node:test';
import assert from 'node:assert/strict';

const { buildTokens, quoteArg, renderCommand, reviewEntries, renderReview } = await import(
  '../../src/runtime/wizard/render.js'
);
const { fieldsOf } = await import('../../src/runtime/fields.js');
const { scanTokens, mapPositionals } = await import('../../src/runtime/args.js');
const { booleanFlagNames, applySpec } = await import('../../src/runtime/spec.js');

/** 走一遍「生成 token → 用同一套扫描器解回来」，验证值不变。 */
function roundTrip(cmd, values) {
  const tokens = buildTokens(fieldsOf(cmd), values);
  const { positionals, flags } = scanTokens(tokens, booleanFlagNames(cmd));
  return { tokens, parsed: { ...mapPositionals(positionals, cmd), ...flags } };
}

const cmd = {
  args: ['id'],
  flags: {
    letters: { type: 'string', required: true },
    dir: { type: 'string' },
    'dry-run': { type: 'boolean' },
  },
};

test('buildTokens：位置参数在前，flag 在后', () => {
  const { tokens } = roundTrip(cmd, { id: 'zz', letters: 'zz', dir: '../nx-zz' });
  assert.deepEqual(tokens, ['zz', '--letters', 'zz', '--dir', '../nx-zz']);
});

test('回读保真：普通值原样还原', () => {
  const { parsed } = roundTrip(cmd, { id: 'zz', letters: 'zz', dir: '../nx-zz' });
  assert.deepEqual(parsed, { id: 'zz', letters: 'zz', dir: '../nx-zz' });
});

test('回读保真：值以 -- 开头时写成 --name=value', () => {
  // 脚本正文、模板选项里写 `--flag` 很常见，裸值会被当成 flag 吞掉。
  const { tokens, parsed } = roundTrip(cmd, { id: 'zz', letters: 'zz', dir: '--weird' });
  assert.deepEqual(tokens, ['zz', '--letters', 'zz', '--dir=--weird']);
  assert.equal(parsed.dir, '--weird');
});

test('回读保真：位置参数以 -- 开头时用 -- 分隔符挡住', () => {
  const { tokens, parsed } = roundTrip(cmd, { id: '--zz', letters: 'zz' });
  assert.deepEqual(tokens, ['--letters', 'zz', '--', '--zz']);
  assert.equal(parsed.id, '--zz');
});

test('布尔显式 false 写成 --flag=false（不会被误读成「没给」）', () => {
  const { tokens, parsed } = roundTrip(cmd, { id: 'zz', letters: 'zz', 'dry-run': false });
  assert.ok(tokens.includes('--dry-run=false'));
  // 扫描器只做 token → 原始值，布尔强转在 applySpec 里；走完同一条通道才是真实语义。
  assert.equal(applySpec(cmd, parsed)['dry-run'], false);
});

test('位置参数不能跳过：前面缺了后面有值，直接报错', () => {
  const two = { args: ['a', { name: 'b', required: false }], flags: {} };
  assert.throws(() => buildTokens(fieldsOf(two), { b: 'x' }), /位置参数不能跳过/);
});

test('quoteArg：只给安全集外的字符加引号', () => {
  assert.equal(quoteArg('a b'), '"a b"');
  assert.equal(quoteArg(''), '""');
  assert.equal(quoteArg('a&b'), '"a&b"');
  assert.equal(quoteArg('../nx-zz'), '../nx-zz');
  // 中文不是 shell 元字符，不该被无谓地加引号
  assert.equal(quoteArg('中文正文'), '中文正文');
});

test('renderCommand：拼成可直接粘贴的一行', () => {
  assert.equal(renderCommand(['template', 'create'], ['zz', '--dir', 'a b']), 'nx-nx template create zz --dir "a b"');
});

test('回看面板：标出每个值的来源，未设置的显式标出', () => {
  const entries = reviewEntries(
    fieldsOf(cmd),
    { id: 'zz', letters: 'zz' },
    new Set(['letters']),
  );
  assert.deepEqual(
    entries.map((e) => [e.name, e.source, e.value]),
    [
      ['id', 'given', 'zz'],
      ['letters', 'asked', 'zz'],
      ['dir', 'unset', '(未设置)'],
      ['dry-run', 'unset', '(未设置)'],
    ],
  );
  const text = renderReview(entries);
  assert.match(text, /^· id/m);
  assert.match(text, /^\+ letters/m);
});
