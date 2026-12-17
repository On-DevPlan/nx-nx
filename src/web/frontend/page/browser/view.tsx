// 浏览器自动化看板：左侧工作流列表，中间步骤流程看板（节点 → 步骤卡片），右侧 YAML 原文。
//
// 数据全走 typed client（`browser.run` 的 op 分流）：list / show / dry / run。
// - show：原文（YAML/JSON）与元信息
// - dry：插值后的步骤预览（不启动浏览器）
// - run：真跑，结果按节点/步骤顺序贴回看板（需要放宽超时，见 RUN_TIMEOUT_MS）
import { useCallback, useEffect, useState } from 'react';
import { Alert, Badge, Button, Card, Empty, Popconfirm, Space, Spin, Tag, Tooltip } from 'antd';
import { PlayCircleOutlined, ReloadOutlined } from '@ant-design/icons';
import { CliHints } from '../../components/CliHints.js';
import { useStore } from '../../store.js';
import { StepCard } from './step-card.js';
import { NODE_LABEL } from './step-meta.js';
import type { DispatchResult, WorkflowSummary } from '../../../../modules/browser/service.js';

type ShowRes = Extract<DispatchResult, { op: 'show' }>;
type DryRes = Extract<DispatchResult, { op: 'dry' }>;
type RunRes = Extract<DispatchResult, { op: 'run' }>;

/** 浏览器流程可能含 60s 级等待 + 登录/上传，前端默认 30s 超时不够用 */
const RUN_TIMEOUT_MS = 600_000;

function errMsg(e: unknown): string {
  return String((e as { message?: string })?.message || e);
}

export default function BrowserView() {
  const { client } = useStore();
  const [items, setItems] = useState<WorkflowSummary[]>([]);
  const [sel, setSel] = useState<string | null>(null);
  const [show, setShow] = useState<ShowRes | null>(null);
  const [dry, setDry] = useState<DryRes | null>(null);
  const [runRes, setRunRes] = useState<RunRes | null>(null);
  const [err, setErr] = useState('');
  const [loading, setLoading] = useState(false);
  const [running, setRunning] = useState(false);
  const [nonce, setNonce] = useState(0);

  const loadList = useCallback(async () => {
    const res = await client['browser.run']({ op: 'list' });
    if (res.op !== 'list') return;
    setItems(res.items);
    setSel((prev) => prev ?? res.items[0]?.name ?? null);
  }, [client]);

  useEffect(() => {
    setErr('');
    loadList().catch((e) => setErr(errMsg(e)));
  }, [loadList, nonce]);

  useEffect(() => {
    if (!sel) {
      setShow(null);
      setDry(null);
      return;
    }
    let alive = true;
    setLoading(true);
    setErr('');
    setRunRes(null);
    Promise.all([
      client['browser.run']({ op: 'show', name: sel }),
      client['browser.run']({ op: 'dry', name: sel }),
    ])
      .then(([showRes, dryRes]) => {
        if (!alive) return;
        setShow(showRes.op === 'show' ? showRes : null);
        setDry(dryRes.op === 'dry' ? dryRes : null);
      })
      .catch((e) => {
        if (alive) setErr(errMsg(e));
      })
      .finally(() => {
        if (alive) setLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [client, sel, nonce]);

  const run = async () => {
    if (!sel) return;
    setRunning(true);
    setErr('');
    setRunRes(null);
    try {
      const res = await client['browser.run'](
        { op: 'run', name: sel },
        { timeoutMs: RUN_TIMEOUT_MS },
      );
      if (res.op === 'run') setRunRes(res);
    } catch (e) {
      setErr(errMsg(e));
    } finally {
      setRunning(false);
    }
  };

  const current = items.find((w) => w.name === sel);
  const nodeRuns = runRes?.nodes ?? [];

  return (
    <div className="bw-grid">
      <Card
        className="bw-list"
        size="small"
        title="工作流"
        extra={
          <Space size={4}>
            <Badge count={items.length} showZero color="#8b9096" />
            <Tooltip title="刷新列表与当前流程">
              <Button size="small" icon={<ReloadOutlined />} onClick={() => setNonce((n) => n + 1)} />
            </Tooltip>
          </Space>
        }
      >
        {items.map((w) => (
          <button
            key={w.name}
            className={'tpl-item' + (w.name === sel ? ' active' : '')}
            onClick={() => setSel(w.name)}
          >
            <div className="tpl-name bw-wf-name">
              <span>{w.name}</span>
              <Tag className="bw-format">{w.format.toUpperCase()}</Tag>
            </div>
            <div className="tpl-desc muted">
              {w.error ? `✘ ${w.error}` : w.description || '（无描述）'}
            </div>
            <div className="bw-wf-meta muted">
              {w.nodeCount} 节点 · {w.stepCount} 步
            </div>
          </button>
        ))}
        {!items.length && (
          <Empty
            image={Empty.PRESENTED_IMAGE_SIMPLE}
            description="暂无浏览器工作流"
            style={{ margin: '24px 0' }}
          />
        )}
        <CliHints module="browser" />
      </Card>

      <Card
        size="small"
        title={
          <span className="bw-title">
            <span>步骤看板</span>
            {dry && <span className="bw-title-name mono">{dry.workflow}</span>}
          </span>
        }
        extra={
          <Popconfirm
            title="运行这个工作流？"
            description="会启动真实浏览器并按步骤访问站点；请确认文件与账号。"
            okText="运行"
            cancelText="取消"
            disabled={!sel || running}
            onConfirm={() => void run()}
          >
            <Button
              type="primary"
              size="small"
              icon={<PlayCircleOutlined />}
              loading={running}
              disabled={!sel}
            >
              运行
            </Button>
          </Popconfirm>
        }
      >
        {err && <Alert type="error" showIcon message={err} style={{ marginBottom: 10 }} />}
        {loading && (
          <div className="bw-loading">
            <Spin size="small" /> <span className="muted">读取流程…</span>
          </div>
        )}
        {!loading && !dry && (
          <Empty
            image={Empty.PRESENTED_IMAGE_SIMPLE}
            description="选一个工作流查看步骤看板"
            style={{ margin: '24px 0' }}
          />
        )}
        {!loading && dry && (
          <div className="bw-board">
            {current?.description && <div className="bw-desc">{current.description}</div>}
            {Object.keys(dry.vars).length > 0 && (
              <div className="bw-vars">
                <span className="bw-k">vars</span>
                {Object.entries(dry.vars).map(([k, v]) => (
                  <Tag key={k} className="bw-var">
                    {k}: {v}
                  </Tag>
                ))}
              </div>
            )}
            {runRes && (
              <Alert
                type={runRes.ok ? 'success' : 'error'}
                showIcon
                style={{ marginBottom: 10 }}
                message={runRes.ok ? '运行完成' : `运行失败：${runRes.error ?? '未知错误'}`}
              />
            )}
            {dry.nodes.map((node) => {
              const nodeRun = nodeRuns.find((n) => n.id === node.id);
              const nodeSkipped = node.status === 'skipped';
              return (
                <section
                  key={node.id}
                  className={'bw-node' + (nodeSkipped ? ' is-skipped' : '')}
                >
                  <div className="bw-node-head">
                    <Tag className="bw-node-type">{NODE_LABEL[node.type] ?? node.type}</Tag>
                    <code className="bw-node-id">{node.id}</code>
                    {node.when && <Tag className="bw-when">当 {node.when}</Tag>}
                    {nodeSkipped && <Tag>已跳过</Tag>}
                    {nodeRun && (
                      <span className="bw-node-result">
                        <Badge
                          status={
                            nodeRun.status === 'ok'
                              ? 'success'
                              : nodeRun.status === 'failed'
                                ? 'error'
                                : 'default'
                          }
                          text={
                            nodeRun.status === 'ok'
                              ? '已完成'
                              : nodeRun.status === 'failed'
                                ? '失败'
                                : '跳过'
                          }
                        />
                      </span>
                    )}
                    {node.browser && (
                      <span className="bw-node-meta muted">
                        {node.browser.session ? `会话 ${node.browser.session}` : '临时会话'} ·{' '}
                        {node.browser.headless ? 'headless' : '有界面'} · {node.browser.channel} ·{' '}
                        {node.browser.timeout}ms
                      </span>
                    )}
                  </div>

                  {node.set && (
                    <div className="bw-kv-list">
                      {Object.entries(node.set).map(([k, v]) => (
                        <div className="bw-kv" key={k}>
                          <span className="bw-k">{k}</span>
                          <code className="bw-v">{v}</code>
                        </div>
                      ))}
                    </div>
                  )}

                  {node.steps && (
                    <div className="bw-steps">
                      {node.steps.map((step, i) => (
                        <StepCard
                          key={i}
                          index={i}
                          step={step}
                          result={nodeRun?.browser?.steps?.[i]}
                          dimmed={nodeSkipped}
                        />
                      ))}
                    </div>
                  )}

                  {nodeRun?.status === 'failed' && nodeRun.detail && (
                    <div className="bw-node-error bad">{nodeRun.detail}</div>
                  )}
                </section>
              );
            })}
          </div>
        )}
      </Card>

      <Card
        size="small"
        title={
          <span className="bw-title">
            <span>原文</span>
            {show && <Tag className="bw-format">{show.format.toUpperCase()}</Tag>}
          </span>
        }
      >
        {show ? (
          <pre className="bw-source">{show.text}</pre>
        ) : (
          <Empty
            image={Empty.PRESENTED_IMAGE_SIMPLE}
            description="选一个工作流查看原文"
            style={{ margin: '24px 0' }}
          />
        )}
      </Card>
    </div>
  );
}
