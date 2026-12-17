// 步骤动作的展示元数据：短标签 + 人话提示 + 视觉色条。
// 只做展示，不参与执行；新增步骤动作时在这里补一条（未知动作会原样兜底）。
export interface ActionMeta {
  hint: string;
  tone: 'navy' | 'blue' | 'green' | 'amber' | 'violet' | 'teal' | 'slate';
}

export const ACTION_META: Record<string, ActionMeta> = {
  open: { hint: '打开页面', tone: 'navy' },
  wait: { hint: '等待元素 / 时间', tone: 'slate' },
  fill: { hint: '填写输入框', tone: 'blue' },
  click: { hint: '点击元素', tone: 'green' },
  upload: { hint: '上传文件', tone: 'amber' },
  select: { hint: '下拉选择', tone: 'blue' },
  text: { hint: '读取文本到变量', tone: 'violet' },
  probe: { hint: '探测元素是否存在', tone: 'teal' },
  snapshot: { hint: '记录可访问性快照', tone: 'slate' },
  screenshot: { hint: '截图', tone: 'slate' },
};

export function metaOf(action: string): ActionMeta {
  return ACTION_META[action] ?? { hint: '', tone: 'slate' };
}

export const NODE_LABEL: Record<string, string> = {
  browser: '浏览器操作',
  set: '变量赋值',
};

/** 步骤上值得展示的字段（按这个顺序渲染，空值跳过）。 */
export const STEP_FIELDS: { key: string; label: string }[] = [
  { key: 'url', label: 'url' },
  { key: 'selector', label: 'selector' },
  { key: 'value', label: 'value' },
  { key: 'files', label: 'files' },
  { key: 'waitFor', label: 'waitFor' },
  { key: 'waitForMs', label: 'waitForMs' },
  { key: 'as', label: 'as' },
  { key: 'path', label: 'path' },
  { key: 'timeout', label: 'timeout' },
];

/** 把任意步骤字段值格式化成一行可读文本。 */
export function formatStepValue(value: unknown): string {
  if (Array.isArray(value)) return value.map(String).join(', ');
  return String(value);
}
