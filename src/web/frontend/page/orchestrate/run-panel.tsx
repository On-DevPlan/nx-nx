// 运行结果：按链路列出每个节点的状态 / 耗时 / 输出 / 产出变量。
//
// 画布上的节点卡只保留状态点，两者靠 id 对齐；节点产出的变量（outputs）
// 在这里单独列出来，方便确认上游输出确实传给了下游。
import { Tag } from '@douyinfe/semi-ui';
import type { NodeRun, RunRes } from './shared.js';

const STATUS_TEXT: Record<NodeRun['status'], string> = { ok: '完成', failed: '失败' };

export function RunPanel({ res }: { res: RunRes }) {
  return (
    <section className="oc-run-panel" aria-label="运行结果">
      <div className="oc-run-head">
        <Tag color={res.ok ? 'green' : 'red'} size="small">
          {res.ok ? '✔ 运行完成' : '✘ 运行失败'}
        </Tag>
        <span className="muted">
          {res.flow} · {res.nodes.length} 个节点
        </span>
        {res.error && <span className="bad oc-run-error">{res.error}</span>}
      </div>
      <ol className="oc-run-list">
        {res.nodes.map((n) => {
          const vars = Object.entries(n.outputs ?? {}).filter(([k]) => k !== 'output');
          return (
            <li key={n.id} className={'oc-run-item is-' + n.status}>
              <details open={n.status === 'failed'}>
                <summary>
                  <span className="oc-run-mark">{n.status === 'ok' ? '✔' : '✘'}</span>
                  <span className="oc-run-id mono">{n.id}</span>
                  <span className="oc-run-title">{n.title}</span>
                  <span className="muted mono oc-run-res">{n.resource}</span>
                  <span className="muted oc-run-time">{n.durationMs}ms</span>
                  <span className="muted oc-run-status">{STATUS_TEXT[n.status]}</span>
                </summary>
                {n.detail && <div className="oc-run-detail bad">{n.detail}</div>}
                {vars.length > 0 && (
                  <div className="oc-run-outputs" data-testid={`run-outputs-${n.id}`}>
                    {vars.map(([k, v]) => (
                      <div key={k} className="oc-run-kv mono">
                        <span className="muted">
                          {n.id}.{k}
                        </span>{' '}
                        = {v}
                      </div>
                    ))}
                  </div>
                )}
                {n.output ? (
                  <pre className="oc-run-output">{n.output}</pre>
                ) : (
                  <div className="muted oc-run-detail">（没有输出）</div>
                )}
              </details>
            </li>
          );
        })}
        {!res.nodes.length && <li className="muted">（没有节点被执行）</li>}
      </ol>
    </section>
  );
}
