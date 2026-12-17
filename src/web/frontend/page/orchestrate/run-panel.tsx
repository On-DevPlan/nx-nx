// 运行结果：按链路列出每个节点的状态 / 耗时 / 输出。
//
// 上一版把 stdout 直接糊在画布底部一块 <pre> 里——节点一多就盖住画布，也分不清
// 哪段日志属于哪个节点。这里改成画布下方的一条结果带：一行一个节点（可折叠），
// 画布上的节点卡只保留状态点，两者靠 id 对齐。
import type { NodeRun, RunRes } from './shared.js';

const STATUS_TEXT: Record<NodeRun['status'], string> = { ok: '完成', failed: '失败' };

export function RunPanel({ res }: { res: RunRes }) {
  return (
    <section className="oc-run-panel" aria-label="运行结果">
      <div className="oc-run-head">
        <span className={res.ok ? 'ok' : 'bad'}>{res.ok ? '✔ 运行完成' : '✘ 运行失败'}</span>
        <span className="muted">
          {res.flow} · {res.nodes.length} 个节点
        </span>
        {res.error && <span className="bad oc-run-error">{res.error}</span>}
      </div>
      <ol className="oc-run-list">
        {res.nodes.map((n) => (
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
              {n.output ? (
                <pre className="oc-run-output">{n.output}</pre>
              ) : (
                <div className="muted oc-run-detail">（没有输出）</div>
              )}
            </details>
          </li>
        ))}
        {!res.nodes.length && <li className="muted">（没有节点被执行）</li>}
      </ol>
    </section>
  );
}
