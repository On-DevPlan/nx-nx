// 脚本工作台右侧：输出 / 变量堆 / 内置函数 / 运行台账。
//
// 四块内容的共同点：都是「这次执行产生了什么」的不同切面。
//   output   过程（stdout / stderr，带 ANSI 色，虚拟滚动）
//   heap     产出（变量堆：键 / 类型 / 描述 / 可复制 JSON）
//   aliases  能力（脚本里能直接调的内置函数）
//   runs     历史（每次运行一行，点一行看当时报了什么错）
//
// 组件库：Semi UI（Tabs / Tag / Empty）+ 自绘轻表，与编排页同一套工作台风格。
import { Card, Empty, Tabs, Tag } from '@douyinfe/semi-ui';
import { Copyable } from '../../components/ui.jsx';
import { LogView } from './log-view.js';
import type { AliasInfo, HeapRow, RunRecord, RunResult, SandboxResult, SideTab } from './helpers.js';

interface Props {
  tab: SideTab;
  onTab: (tab: SideTab) => void;
  runResult: RunResult | null;
  sandbox: SandboxResult | null;
  heap: HeapRow[];
  aliasGroups: [string, AliasInfo[]][];
  runs: RunRecord[];
  runsLoading: boolean;
}

export function ScriptSide({ tab, onTab, runResult, sandbox, heap, aliasGroups, runs, runsLoading }: Props) {
  const stdout = runResult?.stdout.trimEnd() ?? '';
  const stderr = runResult?.stderr.trimEnd() ?? '';
  const sandboxLogs = sandbox?.logs.join('\n') ?? '';

  // 输出面板：沙箱与 Node 两路的日志合在一处展示（谁跑的由 meta 行说明）
  const outputText = [
    sandboxLogs && `$ 沙箱日志\n${sandboxLogs}`,
    sandbox?.error && `$ 沙箱错误\n${sandbox.error}`,
    stdout && `$ stdout\n${stdout}`,
    stderr && `$ stderr\n${stderr}`,
  ]
    .filter(Boolean)
    .join('\n\n');

  const output = (
    <div className="script-output">
      {(runResult || sandbox) && (
        <div className="script-run-meta">
          {sandbox ? (
            <>
              <Tag size="small" color={sandbox.ok ? 'green' : 'red'}>
                {sandbox.ok ? '沙箱 ok' : '沙箱失败'}
              </Tag>
              <span className="muted mono">
                {sandbox.durationMs}ms · 上限 {sandbox.timeoutMs}ms/{sandbox.memoryMb}MB
                {sandbox.panels.length ? ` · 面板 ${sandbox.panels.join(', ')}` : ' · 未装面板'}
              </span>
            </>
          ) : (
            <>
              <Tag size="small" color={runResult?.code === 0 ? 'green' : 'red'}>
                退出码 {runResult?.code}
              </Tag>
              <span className="muted mono">{runResult?.script}</span>
            </>
          )}
        </div>
      )}
      {outputText ? (
        <LogView text={outputText} />
      ) : (
        <Empty description="运行后在这里看输出（ANSI 着色 · 虚拟滚动）" style={{ margin: '24px 0' }} />
      )}
    </div>
  );

  const heapPane = (
    <div className="script-heap">
      {!heap.length ? (
        <Empty
          description="变量堆为空——脚本里用 set(key, value)（沙箱）或面板导出放产出"
          style={{ margin: '24px 0' }}
        />
      ) : (
        <>
          <div className="heap-head muted">
            共 {heap.length} 项 · Map / Set / 函数只报类型，不泄露地址与句柄
          </div>
          <div className="script-table script-table-heap">
            <div className="script-table-row is-head">
              <span>键</span>
              <span>类型</span>
              <span>值 / 说明</span>
            </div>
            {heap.map((row) => {
              const copyText =
                row.json !== null && row.json !== undefined ? JSON.stringify(row.json, null, 2) : row.describe;
              return (
                <div className="script-table-row" key={row.key}>
                  <span className="mono heap-key">{row.key}</span>
                  <span>
                    <Tag size="small" color="blue" className="tag-type">
                      {row.type}
                    </Tag>
                  </span>
                  <span className="heap-desc-wrap" title={row.describe}>
                    <Copyable className="mono heap-desc" text={copyText}>
                      {row.describe}
                    </Copyable>
                  </span>
                </div>
              );
            })}
          </div>
        </>
      )}
    </div>
  );

  const aliases = (
    <div className="script-aliases">
      {!aliasGroups.length && <Empty description="暂无内置函数" style={{ margin: '24px 0' }} />}
      {aliasGroups.map(([group, items]) => (
        <div key={group}>
          <div className="opt-group-head">
            <span>{group}</span>
            <span className="opt-group-count">{items.length}</span>
          </div>
          {items.map((a) => (
            <div key={a.name} className="row">
              <div className="name mono">{a.name}</div>
              <div className="desc">{a.desc}</div>
            </div>
          ))}
        </div>
      ))}
    </div>
  );

  const runsPane = (
    <div className="script-runs">
      {runsLoading && <div className="muted heap-head">读取台账…</div>}
      {!runsLoading && !runs.length && (
        <Empty description="还没有运行记录" style={{ margin: '24px 0' }} />
      )}
      {!runsLoading && runs.length > 0 && (
        <div className="script-table script-table-runs">
          <div className="script-table-row is-head">
            <span>时间</span>
            <span>结果</span>
            <span>耗时</span>
            <span>来源 / 产出</span>
          </div>
          {runs.map((r) => (
            <div className="script-table-row" key={r.at + r.source}>
              <span className="mono run-at">{r.at.replace('T', ' ').slice(0, 19)}</span>
              <span>
                <Tag size="small" color={r.ok ? 'green' : 'red'}>
                  {r.ok ? 'ok' : 'FAIL'}
                </Tag>
              </span>
              <span className="mono">{r.durationMs}ms</span>
              <div className="run-src">
                <span className="mono">{r.source}</span>
                {r.heapKeys.length > 0 && <span className="muted"> → {r.heapKeys.join(', ')}</span>}
                {r.error && <div className="bad run-err">{r.error}</div>}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );

  return (
    <Card className="script-side-card">
      <Tabs
        className="script-side"
        type="line"
        size="small"
        activeKey={tab}
        onChange={(k) => onTab(k as SideTab)}
        tabList={[
          { itemKey: 'output', tab: '输出' },
          { itemKey: 'heap', tab: `变量堆${heap.length ? ` (${heap.length})` : ''}` },
          { itemKey: 'aliases', tab: '内置函数' },
          { itemKey: 'runs', tab: '台账' },
        ]}
      >
        {output}
        {heapPane}
        {aliases}
        {runsPane}
      </Tabs>
    </Card>
  );
}
