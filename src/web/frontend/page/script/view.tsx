// 脚本工作台：筛选列表（拖拽排序 / 游标分页 / 末尾新建入口） + 编辑区 + 右侧输出面板。
//
// 两条执行通道（此前只有一条，短脚本也被扔进 Node 子进程）：
//   运行（Node）  真子进程：fs / 网络 / 面板里的 async 函数 —— 写业务脚本用
//   沙箱运行      QuickJS 虚拟机：无 fs / 无网络 / 有超时与内存上限 —— 跑片段、跑不可信逻辑
// 界面上按脚本类型只亮其中一个按钮，避免「点错了才发现跑不了」。
//
// 本文件只负责「怎么摆」；状态与动作在 use-workbench.ts。
import { useMemo } from 'react';
import { Button, Card, Empty, Select, Tag, Tooltip } from '@douyinfe/semi-ui';
import { CliHints } from '../../components/CliHints.js';
import { DragHandle, FilterBox, Pager, useDragSort, useListOrder } from '../../components/list.js';
import { SplitLayout, type SplitPaneSpec } from '../../components/split.js';
import { Icon } from '../../icons/index.js';
import { ScriptEditor } from './editor.js';
import { ScriptSide } from './side-panel.js';
import { useWorkbench } from './use-workbench.js';
import type { ScriptInfo } from './helpers.js';

const KIND_LABEL: Record<ScriptInfo['kind'], string> = {
  long: '长脚本 · Node',
  short: '短脚本 · 沙箱',
  shared: '共享面板',
};

// 主页面三栏（脚本列表 / 编辑器 / 输出面板）：编辑器是弹性主栏，列宽可拖分隔线调整并持久化。
const PANES: readonly SplitPaneSpec[] = [
  { key: 'list', label: '脚本列表', width: 220, min: 170, max: 360 },
  { key: 'editor', label: '编辑器', min: 320 },
  { key: 'side', label: '输出面板', width: 340, min: 260, max: 480 },
];

export default function ScriptView() {
  const wb = useWorkbench();
  const ids = useMemo(() => wb.scripts.map((s) => s.name), [wb.scripts]);
  const { orderedIds, setOrder } = useListOrder('nx-nx-order-scripts', ids);
  const byName = useMemo(() => new Map(wb.scripts.map((s) => [s.name, s])), [wb.scripts]);
  const ordered = useMemo(
    () => orderedIds.map((n) => byName.get(n)).filter((s): s is ScriptInfo => Boolean(s)),
    [orderedIds, byName],
  );
  const sort = useDragSort(orderedIds, setOrder);

  return (
    <SplitLayout className="script-grid" storage="script" panes={PANES}>
      <Card
        className="script-list"
        title={
          <span className="bw-title">
            <span>脚本</span>
            <Tag className="bw-count" size="small">
              {wb.total}
            </Tag>
          </span>
        }
        headerExtraContent={
          <Tooltip content="刷新脚本列表">
            <Button
              size="small"
              theme="borderless"
              icon={<Icon name="action-refresh" size={14} />}
              onClick={wb.reloadScripts}
              aria-label="刷新脚本列表"
            />
          </Tooltip>
        }
      >
        <FilterBox
          value={wb.scriptQuery}
          onChange={wb.setScriptQuery}
          placeholder="筛选脚本（名字 / 描述 / 用法）"
          ariaLabel="筛选脚本"
        />
        <Pager
          total={wb.total}
          shown={wb.scripts.length}
          hasPrev={wb.hasPrev}
          hasNext={wb.hasNext}
          onPrev={wb.prevPage}
          onNext={wb.nextPage}
        />
        <div className="list-rows" role="list">
          {ordered.map((s) => (
            <div
              key={s.name}
              role="listitem"
              className={
                'list-row' +
                (s.name === wb.selected ? ' is-active' : '') +
                (sort.dragging === s.name ? ' is-dragging' : '')
              }
              {...sort.dropProps(s.name)}
            >
              <DragHandle id={s.name} sort={sort} />
              <button
                type="button"
                className={'tpl-item' + (s.name === wb.selected ? ' active' : '')}
                onClick={() => void wb.selectScript(s.name)}
              >
                <span className="tpl-name mono">
                  {s.name}
                  <Tag className="list-kind-tag" size="small">
                    {KIND_LABEL[s.kind]}
                  </Tag>
                </span>
                <span className="tpl-desc">{s.description || '—'}</span>
              </button>
            </div>
          ))}
        </div>
        {wb.scriptsLoading && <div className="muted list-note">读取脚本…</div>}
        {!wb.scriptsLoading && !ordered.length && (
          <Empty
            description={wb.scriptQuery.trim() ? '没有匹配的脚本' : '暂无脚本，点下方「新建脚本」开始'}
            style={{ margin: '18px 0' }}
          />
        )}
        {/* 列表最后一项固定是「添加」入口 */}
        <button
          type="button"
          className="list-add"
          onClick={() => void wb.create()}
          disabled={wb.working}
        >
          <Icon name="action-add" size={14} />
          新建脚本
        </button>
        <CliHints module="script" />
      </Card>

      <ScriptEditor
        selected={wb.selected}
        kind={wb.kind}
        path={wb.current?.path}
        content={wb.content}
        dirty={wb.dirty}
        busy={wb.busy}
        customName={wb.customName}
        customValue={wb.customValue}
        err={wb.err}
        params={wb.params}
        paramValues={wb.paramValues}
        onParamValue={(name, value) => wb.setParamValues((prev) => ({ ...prev, [name]: value }))}
        onContent={wb.setContent}
        onCustomName={wb.setCustomName}
        onCustomValue={wb.setCustomValue}
        onSave={wb.save}
        onRun={wb.run}
        onSandbox={wb.runSandbox}
        onDelete={wb.remove}
      />

      <div className="script-side-col">
        <div className="panel-bar">
          <span className="panel-bar-label">装载面板</span>
          <Select
            size="small"
            showClear
            value={wb.panel || undefined}
            placeholder="不装面板"
            onChange={(v) => wb.setPanel(String(v ?? ''))}
            optionList={wb.sharedPanels.map((s) => ({ value: s.name, label: s.name }))}
            style={{ flex: 1, minWidth: 0 }}
          />
          <Tooltip content="刷新运行台账">
            <Button
              size="small"
              theme="borderless"
              icon={<Icon name="action-refresh" size={14} />}
              onClick={() => void wb.loadRuns()}
              aria-label="刷新运行台账"
            />
          </Tooltip>
        </div>
        <ScriptSide
          tab={wb.tab}
          onTab={wb.setTab}
          runResult={wb.runResult}
          sandbox={wb.sandbox}
          heap={wb.heap}
          aliasGroups={wb.aliasGroups}
          runs={wb.runs}
          runsLoading={wb.runsLoading}
        />
      </div>
      {wb.dialogNode}
    </SplitLayout>
  );
}
