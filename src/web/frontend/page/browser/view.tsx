// 浏览器自动化看板：左侧工作流列表，中间步骤流程看板（节点 → 步骤卡片），右侧 YAML 原文。
//
// 数据全走 typed client（`browser.run` 的 op 分流）：list / show / dry / run。
// - show：原文（YAML/JSON）与元信息
// - dry：插值后的步骤预览（不启动浏览器）
// - run：真跑，结果按节点/步骤顺序贴回看板（需要放宽超时，见 RUN_TIMEOUT_MS）
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Alert, Badge, Button, Card, Empty, Popconfirm, Segmented, Space, Spin, Tag, Tooltip } from 'antd';
import { InfoCircleOutlined, PlayCircleOutlined, ReloadOutlined } from '@ant-design/icons';
import { CliHints } from '../../components/CliHints.js';
import { useStore } from '../../store.js';
import { StepCard } from './step-card.js';
import { NODE_LABEL } from './step-meta.js';
import { VarForm } from './vars-form.js';
import { setTokens } from './vars-form-model.js';
import type { DispatchResult, ModeInfo, WorkflowSummary } from '../../../../modules/browser/service.js';

type ShowRes = Extract<DispatchResult, { op: 'show' }>;
type DryRes = Extract<DispatchResult, { op: 'dry' }>;
type RunRes = Extract<DispatchResult, { op: 'run' }>;

const MODE_OPTIONS = [
  { label: '跟随默认', value: 'auto' },
  { label: '无头', value: 'headless' },
  { label: '有头', value: 'headed' },
] as const;

function modeText(headless: boolean): string {
  return headless ? '无头（headless）' : '有头（弹出浏览器窗口）';
}

function sourceText(source: string): string {
  if (source === 'override') return '本次选择';
  if (source === 'env') return '环境变量 / 启动参数';
  if (source === 'workflow') return '流程配置';
  return '内置默认';
}

/** 浏览器流程可能含 60s 级等待 + 登录/上传，前端默认 30s 超时不够用 */
const RUN_TIMEOUT_MS = 600_000;

function errMsg(e: unknown): string {
  return String((e as { message?: string })?.message || e);
}

/** 稳定空对象：换流程时表单值派生自它，避免每次渲染生成新引用触发无谓的 dry effect。 */
const EMPTY_VARS: Record<string, string> = {};

export default function BrowserView() {
  const { client, ui, patchUi } = useStore();
  const [items, setItems] = useState<WorkflowSummary[]>([]);
  const [defaultMode, setDefaultMode] = useState<ModeInfo | null>(null);
  const [sel, setSel] = useState<string | null>(null);
  const [show, setShow] = useState<ShowRes | null>(null);
  const [dry, setDry] = useState<DryRes | null>(null);
  const [varState, setVarState] = useState<{ sel: string | null; values: Record<string, string> }>({
    sel: null,
    values: {},
  });
  const [runRes, setRunRes] = useState<RunRes | null>(null);
  const [err, setErr] = useState('');
  const [loading, setLoading] = useState(false);
  const [running, setRunning] = useState(false);
  const [nonce, setNonce] = useState(0);

  // 「跟随默认」= 不带 headless 参数，交给服务端（env / 流程）决定。
  const modeOverride =
    ui.browserMode === 'auto' ? undefined : ui.browserMode === 'headless';

  // 表单草稿按流程隔离：换了流程就是另一份空表单，不会把旧流程的变量带过去。
  const declaredVars = show?.workflow?.vars ?? {};
  const varValues = varState.sel === sel ? varState.values : EMPTY_VARS;
  const setArgs = useMemo(() => setTokens(varValues), [varValues]);
  const setVarValue = (name: string, value: string) =>
    setVarState((prev) => ({
      sel,
      values: { ...(prev.sel === sel ? prev.values : {}), [name]: value },
    }));

  const loadList = useCallback(async () => {
    const res = await client['browser.run']({ op: 'list' });
    if (res.op !== 'list') return;
    setItems(res.items);
    setDefaultMode(res.defaultMode);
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
    setDry(null);
    client['browser.run']({ op: 'show', name: sel })
      .then((showRes) => {
        if (alive) setShow(showRes.op === 'show' ? showRes : null);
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

  // 预演（dry）：换流程 / 刷新 / 切模式立即拉一次；表单变量变了才防抖重算，
  // 避免逐字输入把请求打爆。
  const lastDryRef = useRef<{ trigger: string; sig: string }>({ trigger: '', sig: '' });
  useEffect(() => {
    if (!sel) return;
    const trigger = `${sel}|${nonce}|${String(modeOverride)}`;
    const sig = setArgs.join('\n');
    const prev = lastDryRef.current;
    const triggerChanged = prev.trigger !== trigger;
    if (!triggerChanged && prev.sig === sig) return;
    lastDryRef.current = { trigger, sig };
    let alive = true;
    const timer = setTimeout(() => {
      client['browser.run']({ op: 'dry', name: sel, headless: modeOverride, set: setArgs })
        .then((r) => {
          if (alive && r.op === 'dry') setDry(r);
        })
        .catch((e) => {
          if (alive) setErr(errMsg(e));
        });
    }, triggerChanged ? 0 : 350);
    return () => {
      alive = false;
      clearTimeout(timer);
    };
  }, [client, sel, nonce, modeOverride, setArgs]);

  const run = async () => {
    if (!sel) return;
    setRunning(true);
    setErr('');
    setRunRes(null);
    try {
      const res = await client['browser.run'](
        { op: 'run', name: sel, headless: modeOverride, set: setArgs },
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
          <Space size={8} className="bw-run-bar">
            <Segmented
              size="small"
              aria-label="浏览器运行模式"
              value={ui.browserMode}
              options={MODE_OPTIONS.map((o) => ({ ...o }))}
              onChange={(v) => patchUi({ browserMode: v as 'auto' | 'headless' | 'headed' })}
            />
            <Tooltip
              title={
                defaultMode
                  ? `「跟随默认」= 服务端当前：${modeText(defaultMode.headless)}` +
                    `（${sourceText(defaultMode.source)}` +
                    (defaultMode.source === 'env' ? ` · ${defaultMode.envVar}` : '') +
                    '）。在这里选「有头/无头」只影响本面板的运行，刷新后仍保留。'
                  : '跟随服务端默认（环境变量 / 启动参数 / 流程配置）'
              }
            >
              <InfoCircleOutlined className="bw-mode-help" />
            </Tooltip>
            <Popconfirm
              title="运行这个工作流？"
              description={
                '会启动真实浏览器并按步骤访问站点；请确认文件与账号。' +
                (modeOverride === undefined ? '' : ` 本次模式：${modeText(modeOverride)}。`)
              }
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
          </Space>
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
            <div className="bw-vars-form-wrap">
              <div className="bw-vars-head">
                <span className="bw-k">vars</span>
                <span className="muted">填值即可覆盖流程默认值，留空用默认</span>
              </div>
              <VarForm vars={declaredVars} values={varValues} onValue={setVarValue} />
            </div>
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
                        {node.browser.headless ? '无头' : '有头'}（
                        {sourceText(node.browser.modeSource)}） · {node.browser.channel} ·{' '}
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
