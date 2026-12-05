// 向导的「问什么」：字段归一化 + 计划。
//
// 这一层是纯函数，不需要终端——它决定「哪些字段会变成问题」，
// 一旦判断错，后面交互做得再好也是问错东西。
import { test } from 'node:test';
import assert from 'node:assert/strict';

const { fieldsOf, optionFields } = await import('../../src/runtime/fields.js');
const { questionsFor, editableFields, validateFor, messageOf } = await import(
  '../../src/runtime/wizard/plan.js'
);

test('fieldsOf：位置参数在前，flag 在后', () => {
  const fields = fieldsOf({
    args: ['id', { name: 'extra', required: false }],
    flags: { dir: { type: 'string' } },
  });
  assert.deepEqual(
    fields.map((f) => [f.name, f.positional === true, f.required]),
    [
      ['id', true, true],
      ['extra', true, false],
      ['dir', false, false],
    ],
  );
});

test('fieldsOf：有默认值的 flag 不算必填（默认值已是「不给也能跑」）', () => {
  const fields = fieldsOf({ flags: { port: { type: 'number', required: true, default: 7920 } } });
  assert.equal(fields[0].required, false);
  assert.equal(fields[0].default, 7920);
});

test('fieldsOf：enum 归一成候选，同名位置参数与 flag 只列一次', () => {
  // git i 就是这么声明的：位置参数 operation + 同名 flag，两种写法都收。
  const fields = fieldsOf({
    args: [{ name: 'operation', required: false }],
    flags: {
      operation: { type: 'string', hint: '预选操作' },
      side: { type: 'string', enum: ['ours', 'theirs'] },
    },
  });
  assert.deepEqual(fields.map((f) => f.name), ['operation', 'side']);
  assert.equal(fields[0].positional, true);
  assert.equal(fields[1].kind, 'enum');
  assert.deepEqual(fields[1].enumValues, ['ours', 'theirs']);
});

test('optionFields：模板选项的 label / values / pattern 都带过来', () => {
  const fields = optionFields([
    { name: 'letters', type: 'letters', label: '项目字母', required: true, hint: '1~5 位小写字母' },
    { name: 'scheme', type: 'enum', label: 'logo 撞色', default: 'mars', values: ['klein', 'mars'] },
  ]);
  assert.equal(fields[0].label, '项目字母');
  assert.equal(fields[0].required, true);
  // letters 的格式约束来自 core 的同一份正则，避免向导与执行期两套规则。
  assert.match(fields[0].pattern, /a-z/);
  assert.equal(fields[1].required, false);
  assert.deepEqual(fields[1].enumValues, ['klein', 'mars']);
  assert.equal(messageOf(fields[0]), '项目字母 — 1~5 位小写字母');
});

test('questionsFor：只问必填且没给的', () => {
  const fields = fieldsOf({
    args: ['id'],
    flags: { letters: { type: 'string', required: true }, dir: { type: 'string' } },
  });
  assert.deepEqual(
    questionsFor(fields, new Set(['id'])).map((q) => q.field.name),
    ['letters'],
  );
  // 已给的绝不重复问
  assert.deepEqual(questionsFor(fields, new Set(['id', 'letters'])).map((q) => q.field.name), []);
});

test('questionsFor：hint.ask 让可选字段也问，skipIfProvided 给了就跳过', () => {
  const fields = fieldsOf({
    flags: { content: { type: 'string' }, file: { type: 'string' } },
  });
  const hint = { ask: ['content'], skipIfProvided: ['file'] };
  assert.deepEqual(questionsFor(fields, new Set(), hint).map((q) => q.field.name), ['content']);
  assert.deepEqual(questionsFor(fields, new Set(['file']), hint).map((q) => q.field.name), []);
});

test('editableFields：问过的 + 自己给过的都可改', () => {
  const fields = fieldsOf({ args: ['id'], flags: { letters: { type: 'string' }, dir: { type: 'string' } } });
  assert.deepEqual(
    editableFields(fields, new Set(['id']), ['letters']).map((f) => f.name),
    ['id', 'letters'],
  );
});

test('validateFor：空值 / 非数字 / 正则不匹配都要拦住', () => {
  assert.equal(validateFor({ name: 'x', kind: 'string', required: true })(''), '不能为空');
  assert.equal(validateFor({ name: 'n', kind: 'number', required: true })('abc'), '必须是数字');
  const letters = validateFor({ name: 'letters', kind: 'string', required: true, pattern: '^[a-z]{1,5}$' });
  assert.match(letters('ABC'), /格式不对/);
  assert.equal(letters('zz'), undefined);
});
