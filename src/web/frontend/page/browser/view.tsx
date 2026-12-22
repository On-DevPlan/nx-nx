// 浏览器自动化看板：左侧工作流列表，中间步骤流程看板（节点 → 步骤卡片），右侧 YAML 原文。
//
// 数据全走 typed client（`browser.run` 的 op 分流）：list / show / dry / run。
// - show：原文（YAML/JSON）与元信息
// - dry：插值后的步骤预览（不启动浏览器）
// - run：真跑，结果按节点/步骤顺序贴回看板（需要放宽超时，见 RUN_TIMEOUT_MS）
//
// 组件库：Semi UI + lucide 图标，与编排页同一套工作台风格（去掉 antd 灰阶感）。
import { useEffect, useMemo, useRef, useState } from 'react';
import { Banner, Button, Card, Empty, Popconfirm, Space, Spin, Tag, Tooltip } from '@douyinfe/semi-ui';
import { Info, Play } from 'lucide-react';
import { CliHints } from '../../components/CliHints.js';
import { DragHandle, FilterBox, Pager, useDragSort, useListOrder } from '../../components/list.js';
import { SplitLayout, type SplitPaneSpec } from '../../components/split.js';
import { Icon } from '../../icons/index.js';
import { useStore } from '../../store.js';
import { StepCard } from './step-card.js';
import { NODE_LABEL } from './step-meta.js';
import { VarForm } from './vars-form.js';
import { setTokens } from './vars-form-model.js';
import type { DispatchResult, ModeInfo, WorkflowSummary } from '../../../../modules/browser/service.js';

// 主页面三栏（工作流列表 / 步骤看板 / 原文）：看板是弹性主栏，列宽可拖分隔线调整并持久化。
const PANES: readonly SplitPaneSpec[] = [
  { key: 'list', label: '工作流列表', width: 250, min: 180, max: 380 },
  { key: 'board', label: '步骤看板', min: 320 },
  { key: 'source', label: '原文', width: 330, min: 240, max: 480 },
];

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
  // 列表：服务端筛选 + 游标分页
  const [query, setQuery] = useState('');
  const [debouncedQuery, setDebouncedQuery] = useState('');
  const [cursorStack, setCursorStack] = useState<string[]>([]);
  const [nextCursor, setNextCursor] = useState<string | undefined>(undefined);
  const [total, setTotal] = useState(0);
  const [listLoading, setListLoading] = useState(false);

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

  useEffect(() => {
    const t = setTimeout(() => setDebouncedQuery(query), 200);
    return () => clearTimeout(t);
  }, [query]);

  useEffect(() => {
    setCursorStack([]);
  }, [debouncedQuery]);

  const cursor = cursorStack[cursorStack.length - 1];

  useEffect(() => {
    let alive = true;
    setListLoading(true);
    setErr('');
    client['browser.run']({
      op: 'list',
      q: debouncedQuery.trim() || undefined,
      cursor,
      limit: 50,
    })
      .then((res) => {
        if (!alive || res.op !== 'list') return;
        setItems(res.items);
        setDefaultMode(res.defaultMode);
        setTotal(res.total ?? res.items.length);
        setNextCursor(res.nextCursor);
        setSel((prev) =>
          prev && res.items.some((w) => w.name === prev) ? prev : (res.items[0]?.name ?? null),
        );
      })
      .catch((e) => {
        if (alive) setErr(errMsg(e));
      })
      .finally(() => {
        if (alive) setListLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [client, debouncedQuery, cursor, nonce]);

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
  const ids = useMemo(() => items.map((w) => w.name), [items]);
  const { orderedIds, setOrder } = useListOrder('nx-nx-order-browser', ids);
  const byName = useMemo(() => new Map(items.map((w) => [w.name, w])), [items]);
  const orderedItems = useMemo(
    () => orderedIds.map((n) => byName.get(n)).filter((w): w is WorkflowSummary => Boolean(w)),
    [orderedIds, byName],
  );
  const sort = useDragSort(orderedIds, setOrder);

  return (
    <SplitLayout className="bw-grid" storage="browser" panes={PANES}>
      <Card
        className="bw-list"
        title={
          <span className="bw-title">
            <span>工作流</span>
            <Tag className="bw-count" size="small">
              {total}
            </Tag>
          </span>
        }
        headerExtraContent={
          <Tooltip content="刷新列表与当前流程">
            <Button
              size="small"
              theme="borderless"
              icon={<Icon name="action-refresh" size={14} />}
              onClick={() => setNonce((n) => n + 1)}
              aria-label="刷新列表与当前流程"
            />
          </Tooltip>
        }
      >
        <FilterBox
          value={query}
          onChange={setQuery}
          placeholder="筛选工作流（名字 / 描述）"
          ariaLabel="筛选工作流"
        />
        <Pager
          total={total}
          shown={items.length}
          hasPrev={cursorStack.length > 0}
          hasNext={Boolean(nextCursor)}
          onPrev={() => setCursorStack((s) => s.slice(0, -1))}
          onNext={() => nextCursor && setCursorStack((s) => [...s, nextCursor])}
        />
        <div className="list-rows" role="list">
          {orderedItems.map((w) => (
            <div
              key={w.name}
              role="listitem"
              className={
                'list-row' +
                (w.name === sel ? ' is-active' : '') +
                (sort.dragging === w.name ? ' is-dragging' : '')
              }
              {...sort.dropProps(w.name)}
            >
              <DragHandle id={w.name} sort={sort} />
              <button
                type="button"
                className={'tpl-item' + (w.name === sel ? ' active' : '')}
                onClick={() => setSel(w.name)}
              >
                <span className="tpl-name bw-wf-name">
                  <span>{w.name}</span>
                  <Tag className="bw-format" size="small">
                    {w.format.toUpperCase()}
                  </Tag>
                </span>
                <span className="tpl-desc">
                  {w.error ? `✘ ${w.error}` : w.description || '（无描述）'}
                </span>
                <span className="bw-wf-meta muted">
                  {w.nodeCount} 节点 · {w.stepCount} 步
                </span>
              </button>
            </div>
          ))}
        </div>
        {listLoading && <div className="muted list-note">读取工作流…</div>}
        {!listLoading && !orderedItems.length && (
          <Empty
            description={query.trim() ? '没有匹配的工作流' : '暂无浏览器工作流'}
            style={{ margin: '24px 0' }}
          />
        )}
        <CliHints module="browser" />
      </Card>

      <Card
        className="bw-board-card"
        title={
          <span className="bw-title">
            <span>步骤看板</span>
            {dry && <span className="bw-title-name mono">{dry.workflow}</span>}
          </span>
        }
        headerExtraContent={
          <Space spacing={8} className="bw-run-bar">
            <div className="bw-seg" role="group" aria-label="浏览器运行模式">
              {MODE_OPTIONS.map((o) => {
                const active = ui.browserMode === o.value;
                return (
                  <Button
                    key={o.value}
                    size="small"
                    className={'bw-seg-btn' + (active ? ' is-active' : '')}
                    theme={active ? 'solid' : 'borderless'}
                    type={active ? 'primary' : 'tertiary'}
                    aria-pressed={active}
                    onClick={() => patchUi({ browserMode: o.value })}
                  >
                    {o.label}
                  </Button>
                );
              })}
            </div>
            <Tooltip
              content={
                defaultMode
                  ? `「跟随默认」= 服务端当前：${modeText(defaultMode.headless)}` +
                    `（${sourceText(defaultMode.source)}` +
                    (defaultMode.source === 'env' ? ` · ${defaultMode.envVar}` : '') +
                    '）。在这里选「有头/无头」只影响本面板的运行，刷新后仍保留。'
                  : '跟随服务端默认（环境变量 / 启动参数 / 流程配置）'
              }
            >
              <Info size={14} className="bw-mode-help" aria-label="模式说明" />
            </Tooltip>
            <Popconfirm
              title="运行这个工作流？"
              content={
                '会启动真实浏览器并按步骤访问站点；请确认文件与账号。' +
                (modeOverride === undefined ? '' : ` 本次模式：${modeText(modeOverride)}。`)
              }
              okText="运行"
              cancelText="取消"
              disabled={!sel || running}
              onConfirm={() => void run()}
            >
              <Button
                theme="solid"
                type="primary"
                size="small"
                icon={<Play size={14} />}
                loading={running}
                disabled={!sel}
              >
                运行
              </Button>
            </Popconfirm>
          </Space>
        }
      >
        {err && <Banner type="danger" description={err} closeIcon={null} style={{ marginBottom: 10 }} />}
        {loading && (
          <div className="bw-loading">
            <Spin size="small" /> <span className="muted">读取流程…</span>
          </div>
        )}
        {!loading && !dry && (
          <Empty description="选一个工作流查看步骤看板" style={{ margin: '24px 0' }} />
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
              <Banner
                type={runRes.ok ? 'success' : 'danger'}
                closeIcon={null}
                style={{ marginBottom: 10 }}
                description={runRes.ok ? '运行完成' : `运行失败：${runRes.error ?? '未知错误'}`}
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
                    <Tag className="bw-node-type" size="small" color={node.type === 'browser' ? 'green' : 'purple'}>
                      {NODE_LABEL[node.type] ?? node.type}
                    </Tag>
                    <code className="bw-node-id">{node.id}</code>
                    {node.when && <Tag className="bw-when" size="small" color="orange">当 {node.when}</Tag>}
                    {nodeSkipped && <Tag size="small">已跳过</Tag>}
                    {nodeRun && (
                      <Tag
                        className="bw-node-result"
                        size="small"
                        color={
                          nodeRun.status === 'ok'
                            ? 'green'
                            : nodeRun.status === 'failed'
                              ? 'red'
                              : 'grey'
                        }
                      >
                        {nodeRun.status === 'ok'
                          ? '已完成'
                          : nodeRun.status === 'failed'
                            ? '失败'
                            : '跳过'}
                      </Tag>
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
        className="bw-source-card"
        title={
          <span className="bw-title">
            <span>原文</span>
            {show && <Tag className="bw-format" size="small" color="blue">{show.format.toUpperCase()}</Tag>}
          </span>
        }
      >
        {show ? (
          <pre className="bw-source">{show.text}</pre>
        ) : (
          <Empty description="选一个工作流查看原文" style={{ margin: '24px 0' }} />
        )}
      </Card>
    </SplitLayout>
  );
}
