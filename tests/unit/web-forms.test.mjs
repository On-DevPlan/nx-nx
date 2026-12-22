// Web 表单模型的纯逻辑测试（不挂浏览器/React）：
//   浏览器页 vars 表单 → --set tokens
//   编排节点 args / vars ←→ 表单值 + 额外行
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { inferBoolVars, isTruthy, setTokens } from '../../src/web/frontend/page/browser/vars-form-model.js';
import {
  boolLikeCheck,
  buildNodeArgs,
  isBoolLike,
  mergeBrowserVars,
  parseNodeArgs,
  splitBrowserVars,
} from '../../src/web/frontend/page/orchestrate/node-form.js';
import { parseParams } from '../../src/core/script/params.js';

test('setTokens: 已填值拼成 k=v，空值跳过（不覆盖流程默认）', () => {
  assert.deepEqual(setTokens({ url: 'https://b.com/v/1', empty: '', token: 'abc=def' }), [
    'url=https://b.com/v/1',
    'token=abc=def',
  ]);
  assert.deepEqual(setTokens({}), []);
});

test('isTruthy / inferBoolVars: 只有 1/true/yes/on 算开；环境变量引用不当布尔', () => {
  for (const v of ['1', 'true', 'TRUE', 'yes', 'on']) assert.equal(isTruthy(v), true, v);
  for (const v of ['0', 'false', 'no', 'off', '', '  ']) assert.equal(isTruthy(v), false, v);

  const bools = inferBoolVars({ a: '1', b: 'false', c: '0', email: '$ENV:BILI_EMAIL', empty: '' });
  assert.deepEqual(bools, { a: true, b: false, c: false });
});

test('parseNodeArgs: 声明参数（=、空格、裸开关）归到表单值，其余进额外参数行', () => {
  const params = parseParams(
    [
      '// @param port number 18999 端口',
      '// @param host string 127.0.0.1 地址',
      '// @param mode select(dev|prod) dev 模式',
      '// @param verbose boolean false 详细',
    ].join('\n'),
  );
  const { values, extras } = parseNodeArgs(params, [
    '--port=8080',
    '--verbose',
    '--host',
    '1.2.3.4',
    '--mode=dev',
    '{{n1.token}}',
    '--foo=bar',
    '--flag',
  ]);
  assert.deepEqual(values, { port: '8080', host: '1.2.3.4', mode: 'dev', verbose: 'true' });
  assert.deepEqual(extras, [
    { name: '', value: '{{n1.token}}' },
    { name: 'foo', value: 'bar' },
    { name: 'flag', value: '' },
  ]);
});

test('buildNodeArgs / parseNodeArgs 往返：空值不写 token，额外参数保留', () => {
  const params = parseParams(
    ['// @param port number 18999 端口', '// @param verbose boolean false 详细'].join('\n'),
  );
  const { values, extras } = parseNodeArgs(params, ['--port=8080', '--verbose', '{{n1.token}}']);
  const rebuilt = buildNodeArgs(params, values, extras);
  assert.deepEqual(rebuilt, ['--port=8080', '--verbose', '{{n1.token}}']);

  // 清空参数值后不再产生 token
  assert.deepEqual(buildNodeArgs(params, { port: '', verbose: 'false' }, []), []);

  // 同名额外参数不被吞
  const again = parseNodeArgs(params, rebuilt);
  assert.deepEqual(again.values, { port: '8080', verbose: 'true' });
  assert.deepEqual(again.extras, [{ name: '', value: '{{n1.token}}' }]);
});

test('splitBrowserVars / mergeBrowserVars: 声明变量与额外覆盖互不丢，空值不覆盖默认', () => {
  const declared = { url: 'https://b.com', waitLogin: '1' };
  const overrides = { url: 'https://c.com', extra: 'x' };
  const { values, extras } = splitBrowserVars(declared, overrides);
  assert.deepEqual(values, { url: 'https://c.com' });
  assert.deepEqual(extras, [{ name: 'extra', value: 'x' }]);

  const merged = mergeBrowserVars(declared, { url: '', waitLogin: '0' }, extras);
  assert.deepEqual(merged, { waitLogin: '0', extra: 'x' });

  assert.deepEqual(mergeBrowserVars(declared, {}, []), {});
});

test('布尔默认推断只在明显布尔值时生效', () => {
  assert.equal(isBoolLike('1'), true);
  assert.equal(isBoolLike('false'), true);
  assert.equal(isBoolLike(''), false);
  assert.equal(isBoolLike('https://b.com'), false);
  assert.equal(isBoolLike('$ENV:X'), false);
  assert.equal(boolLikeCheck('1'), true);
  assert.equal(boolLikeCheck('off'), false);
});
