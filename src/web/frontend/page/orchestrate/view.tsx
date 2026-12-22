// 工作流编排画布（coze 同款 FlowGram + Semi UI 三栏形态）：
//   左「编排列表」/「资源面板」：脚本与浏览器工作流都是可加成节点的资源
//   中「画布」：FlowGram 自由布局工作台，可拖动 / 缩放 / 平移 / 小地图 / 网格吸附 / 端口拖线
//   右「节点配置」：所选节点的资源引用、参数、输出变量与可用变量；流程变量与描述在下方常驻
//
// 执行语义是**单链**：连线顺序就是运行顺序；分支由脚本自己写，画布不假装支持 DAG。
// 连线的合法性统一交给 core/orchestrate/graph.ts 判定，这里只负责把原因展示出来。
import { useEffect, useMemo, useRef, useState } from 'react';
import { Banner, Button, Card, Empty, Input, Popconfirm, Space, Spin, Tag, Tooltip } from '@douyinfe/semi-ui';
import { CliHints } from '../../components/CliHints.js';
import { DragHandle, FilterBox, Pager, useDragSort, useListOrder } from '../../components/list.js';
import { SplitLayout, type SplitPaneSpec } from '../../components/split.js';
import { useToast } from '../../components/ui.jsx';
import { Icon } from '../../icons/index.js';
import { useStore } from '../../store.js';
import type { DispatchResult, Resources } from '../../../../modules/orchestrate/service.js';
import type { Orchestration, OrchestrationNode } from '../../../../core/orchestrate/schema.js';
import {
  addNode as addNodeToFlow,
  arrangeChain,
  nextNodeId,
  nextNodePosition,
  removeNode as removeNodeFromFlow,
} from '../../../../core/orchestrate/graph.js';
import { Canvas } from './flowgram/canvas.js';
import { EmptyInspector, NodeInspector } from './inspector.js';
import { FlowVarsEditor } from './vars-panel.js';
import { RunPanel } from './run-panel.js';
import { chainOf, errMsg, type NodeRun, type RunRes } from './shared.js';

type ListRes = Extract<DispatchResult, { op: 'list' }>;

/** 编排可能串多个浏览器工作流，前端默认 30s 远不够。 */
const RUN_TIMEOUT_MS = 900_000;

// 主页面四栏（编排列表 / 资源 / 画布 / 节点配置）：画布是弹性主栏，其余列宽可拖分隔线调整并持久化。
const PANES: readonly SplitPaneSpec[] = [
  { key: 'flows', label: '编排', width: 210, min: 150, max: 380 },
  { key: 'res', label: '资源', width: 250, min: 170, max: 420 },
  { key: 'canvas', label: '画布', min: 320 },
  { key: 'inspector', label: '节点配置', width: 300, min: 220, max: 460 },
];

export default function OrchestrateView() {
  const { client } = useStore();
  const toast = useToast();
  const [flows, setFlows] = useState<ListRes['items']>([]);
  const [resources, setResources] = useState<Resources>({ scripts: [], browsers: [] });
  const [sel, setSel] = useState<string | null>(null);
  const [flow, setFlow] = useState<Orchestration | null>(null);
  const [nodeId, setNodeId] = useState<string | null>(null);
  const [newName, setNewName] = useState('');
  const [q, setQ] = useState('');
  const [query, setQuery] = useState('');
  const [debouncedQuery, setDebouncedQuery] = useState('');
  const [cursorStack, setCursorStack] = useState<string[]>([]);
  const [nextCursor, setNextCursor] = useState<string | undefined>(undefined);
  const [total, setTotal] = useState(0);
  const [listLoading, setListLoading] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [err, setErr] = useState('');
  const [hint, setHint] = useState('');
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState<'' | 'save' | 'run'>('');
  const [runRes, setRunRes] = useState<RunRes | null>(null);
  const [nonce, setNonce] = useState(0);
  const skipShowRef = useRef<string | null>(null);
  const flowRef = useRef<Orchestration | null>(null);
  flowRef.current = flow;

  useEffect(() => {
    const t = setTimeout(() => setDebouncedQuery(query), 200);
    return () => clearTimeout(t);
  }, [query]);

  useEffect(() => {
    setCursorStack([]);
  }, [debouncedQuery]);

  const cursor = cursorStack[cursorStack.length - 1];

  // 编排列表：服务端筛选 + 游标分页
  useEffect(() => {
    let alive = true;
    setListLoading(true);
    client['orchestrate.run']({
      op: 'list',
      q: debouncedQuery.trim() || undefined,
      cursor,
      limit: 50,
    })
      .then((list) => {
        if (!alive || list.op !== 'list') return;
        setFlows(list.items);
        setTotal(list.total ?? list.items.length);
        setNextCursor(list.nextCursor);
        setSel((prev) =>
          prev && list.items.some((f) => f.name === prev) ? prev : (list.items[0]?.name ?? null),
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

  // 资源面板（脚本 / 浏览器工作流）
  useEffect(() => {
    let alive = true;
    client['orchestrate.run']({ op: 'resources' })
      .then((res) => {
        if (alive && res.op === 'resources') setResources(res.resources);
      })
      .catch((e) => {
        if (alive) setErr(errMsg(e));
      });
    return () => {
      alive = false;
    };
  }, [client, nonce]);

  useEffect(() => {
    if (!sel) {
      setFlow(null);
      return;
    }
    // 刚新建的编排已经在本地置好 flow，不等 show 回来覆盖空节点
    if (skipShowRef.current === sel) {
      skipShowRef.current = null;
      return;
    }
    let alive = true;
    setLoading(true);
    setErr('');
    setRunRes(null);
    client['orchestrate.run']({ op: 'show', name: sel })
      .then((r) => {
        if (!alive || r.op !== 'show') return;
        setFlow(r.flow);
        setDirty(false);
        setNodeId(r.flow.nodes[0]?.id ?? null);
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
  }, [client, sel]);

  const patchFlow = (next: Orchestration) => {
    const prev = flowRef.current;
    flowRef.current = next;
    setFlow(next);
    setDirty(true);
    setRunRes(null);
    // 删节点（检查器按钮或画布 Delete 键）统一给一次可撤销提示
    if (prev && prev.name === next.name) {
      const gone = prev.nodes.filter((n) => !next.nodes.some((m) => m.id === n.id));
      if (gone.length) {
        toast(`已删除节点 ${gone.map((n) => n.id).join('、')}`, {
          action: {
            label: '撤回',
            onClick: () => {
              flowRef.current = prev;
              setFlow(prev);
              setDirty(true);
              setRunRes(null);
              setNodeId(gone[0]?.id ?? null);
            },
          },
        });
      }
    }
  };

  const patchNode = (id: string, patch: Partial<OrchestrationNode>) => {
    if (!flow) return;
    patchFlow({
      ...flow,
      nodes: flow.nodes.map((n) => (n.id === id ? ({ ...n, ...patch } as OrchestrationNode) : n)),
    });
  };

  const addNode = (type: 'script' | 'browser', name: string) => {
    if (!flow) return;
    const id = nextNodeId(flow);
    const pos = nextNodePosition(flow);
    const node: OrchestrationNode =
      type === 'script'
        ? { id, type: 'script', title: name, ...pos, config: { script: name, args: [] } }
        : { id, type: 'browser', title: name, ...pos, config: { workflow: name, vars: {} } };
    patchFlow(addNodeToFlow(flow, node));
    setNodeId(id);
    setHint('');
  };

  const removeNode = (id: string) => {
    if (!flow) return;
    patchFlow(removeNodeFromFlow(flow, id));
    setNodeId((cur) => (cur === id ? null : cur));
  };

  const createFlow = async () => {
    const name = newName.trim();
    if (!name) return;
    setErr('');
    const body: Orchestration = { version: 1, name, description: '', vars: {}, nodes: [], edges: [] };
    // 本地先置好 flow：用户点完「新建」立刻点资源加节点不会因为请求未回而丢操作
    skipShowRef.current = name;
    flowRef.current = body;
    setFlow(body);
    setSel(name);
    setNodeId(null);
    setDirty(false);
    setNewName('');
    setRunRes(null);
    try {
      await client['orchestrate.run']({ op: 'save', name, text: JSON.stringify(body) });
      // 若保存期间用户已经继续编辑，不要把 dirty 误清掉
      if (flowRef.current === body) setDirty(false);
      setNonce((n) => n + 1);
    } catch (e) {
      skipShowRef.current = null;
      setErr(errMsg(e));
    }
  };

  const save = async () => {
    if (!flow) return;
    setBusy('save');
    setErr('');
    try {
      await client['orchestrate.run']({ op: 'save', name: flow.name, text: JSON.stringify(flow) });
      setDirty(false);
      setNonce((n) => n + 1);
    } catch (e) {
      setErr(errMsg(e));
    } finally {
      setBusy('');
    }
  };

  const run = async () => {
    if (!flow) return;
    setBusy('run');
    setErr('');
    setRunRes(null);
    try {
      // 先保存再跑：画布上的改动就是这次运行的真相。
      if (dirty) await save();
      const r = await client['orchestrate.run']({ op: 'run', name: flow.name }, { timeoutMs: RUN_TIMEOUT_MS });
      if (r.op === 'run') setRunRes(r);
    } catch (e) {
      setErr(errMsg(e));
    } finally {
      setBusy('');
    }
  };

  const removeFlow = async () => {
    if (!flow) return;
    const name = flow.name;
    try {
      const r = await client['orchestrate.run']({ op: 'remove', name });
      if (r.op !== 'remove') return;
      setSel(null);
      setFlow(null);
      setNonce((n) => n + 1);
      toast(`已移入回收箱 ${r.name}`, {
        detail: `回收箱：${r.trash}`,
        action: {
          label: '撤回',
          onClick: async () => {
            try {
              const restored = await client['orchestrate.run']({ op: 'restore', trash: r.trashId });
              if (restored.op !== 'restore') return;
              setQuery('');
              setDebouncedQuery('');
              setCursorStack([]);
              setSel(restored.name);
              setNonce((n) => n + 1);
              toast(`已恢复编排 ${restored.name}`);
            } catch (e) {
              toast(errMsg(e));
            }
          },
        },
      });
    } catch (e) {
      setErr(errMsg(e));
    }
  };

  const order = useMemo(() => (flow ? chainOf(flow) : []), [flow]);
  const selBuiltin = useMemo(() => Boolean(flows.find((f) => f.name === sel)?.builtin), [flows, sel]);
  const runById = useMemo(
    () => new Map<string, NodeRun>((runRes?.nodes ?? []).map((n) => [n.id, n])),
    [runRes],
  );
  const node = flow?.nodes.find((n) => n.id === nodeId) ?? null;

  // 资源面板搜索：脚本与浏览器共用一份关键字（名字 + 描述 + 用途）。
  const keyword = q.trim().toLowerCase();
  const hit = (...fields: (string | undefined)[]) =>
    !keyword || fields.some((f) => (f ?? '').toLowerCase().includes(keyword));
  const shownScripts = useMemo(
    () => resources.scripts.filter((s) => hit(s.name, s.description, s.usage)),
    [resources.scripts, keyword],
  );
  const shownBrowsers = useMemo(
    () => resources.browsers.filter((b) => hit(b.name, b.description)),
    [resources.browsers, keyword],
  );

  // 编排列表的本地拖拽顺序
  const flowIds = useMemo(() => flows.map((f) => f.name), [flows]);
  const { orderedIds: flowOrder, setOrder: setFlowOrder } = useListOrder(
    'nx-nx-order-orchestrate',
    flowIds,
  );
  const flowMap = useMemo(() => new Map(flows.map((f) => [f.name, f])), [flows]);
  const orderedFlows = useMemo(
    () => flowOrder.map((n) => flowMap.get(n)).filter((f): f is ListRes['items'][number] => Boolean(f)),
    [flowOrder, flowMap],
  );
  const flowSort = useDragSort(flowOrder, setFlowOrder);

  return (
    <SplitLayout className="oc-grid" storage="orchestrate" panes={PANES}>
      <Card
        className="oc-flows"
        title={
          <span className="bw-title">
            <span>编排</span>
            <Tag size="small">{total}</Tag>
          </span>
        }
        headerExtraContent={
          <Tooltip content="刷新列表与资源">
            <Button
              size="small"
              theme="borderless"
              icon={<Icon name="action-refresh" size={14} />}
              onClick={() => setNonce((n) => n + 1)}
              aria-label="刷新列表与资源"
            />
          </Tooltip>
        }
      >
        <FilterBox
          value={query}
          onChange={setQuery}
          placeholder="筛选编排（名字 / 描述）"
          ariaLabel="筛选编排"
        />
        <Pager
          total={total}
          shown={flows.length}
          hasPrev={cursorStack.length > 0}
          hasNext={Boolean(nextCursor)}
          onPrev={() => setCursorStack((s) => s.slice(0, -1))}
          onNext={() => nextCursor && setCursorStack((s) => [...s, nextCursor])}
        />
        <div className="list-rows" role="list">
          {orderedFlows.map((f) => (
            <div
              key={f.name}
              role="listitem"
              className={
                'list-row' +
                (f.name === sel ? ' is-active' : '') +
                (flowSort.dragging === f.name ? ' is-dragging' : '')
              }
              {...flowSort.dropProps(f.name)}
            >
              <DragHandle id={f.name} sort={flowSort} />
              <button
                type="button"
                className={'tpl-item' + (f.name === sel ? ' active' : '')}
                onClick={() => setSel(f.name)}
              >
                <span className="tpl-name">
                  {f.name}
                  {f.builtin && (
                    <Tag size="small" className="list-kind-tag">
                      内置案例
                    </Tag>
                  )}
                </span>
                <span className="tpl-desc">{f.error ? `✘ ${f.error}` : f.description || '（无描述）'}</span>
                <span className="muted oc-flow-meta">
                  {f.nodeCount} 节点 · {f.edgeCount} 连线
                </span>
              </button>
            </div>
          ))}
        </div>
        {listLoading && <div className="muted list-note">读取编排…</div>}
        {!listLoading && !orderedFlows.length && (
          <Empty
            description={query.trim() ? '没有匹配的编排' : '暂无编排'}
            style={{ margin: '16px 0' }}
          />
        )}
        {/* 列表最后一项：添加新编排 */}
        <div className="list-add-form">
          <Input
            size="small"
            placeholder="新编排名（字母/数字/-_）"
            value={newName}
            onChange={(v) => setNewName(v)}
            onEnterPress={() => void createFlow()}
          />
          <Button size="small" icon={<Icon name="action-add" size={14} />} onClick={() => void createFlow()}>
            新建
          </Button>
        </div>
      </Card>

      <Card className="oc-res" title="资源">
        <FilterBox
          value={q}
          onChange={setQ}
          placeholder="筛资源（名称 / 描述）"
          ariaLabel="筛资源"
        />
        <div className="oc-res-head">
          <Tag size="small">脚本</Tag>
          <span className="muted">点 + 加为节点</span>
        </div>
        {shownScripts.map((s) => (
          <div className="oc-res-item" key={'s-' + s.name}>
            <div className="oc-res-main">
              <div className="oc-res-name mono">{s.name}</div>
              <div className="oc-res-desc muted">{s.description || s.usage || '（无描述）'}</div>
            </div>
            <Tooltip content="加为脚本节点">
              <Button
                size="small"
                theme="borderless"
                icon={<Icon name="action-add" size={14} />}
                disabled={!flow}
                aria-label={`加为脚本节点 ${s.name}`}
                onClick={() => addNode('script', s.name)}
              />
            </Tooltip>
          </div>
        ))}
        {!shownScripts.length && (
          <div className="muted">{resources.scripts.length ? '（没有匹配的脚本）' : '（没有可运行的脚本）'}</div>
        )}

        <div className="oc-res-head" style={{ marginTop: 12 }}>
          <Tag size="small">浏览器自动化</Tag>
          <span className="muted">点 + 加为节点</span>
        </div>
        {shownBrowsers.map((b) => (
          <div className="oc-res-item" key={'b-' + b.name}>
            <div className="oc-res-main">
              <div className="oc-res-name mono">
                {b.name} <Tag className="bw-format" size="small">{b.format.toUpperCase()}</Tag>
              </div>
              <div className="oc-res-desc muted">{b.description || '（无描述）'}</div>
              <div className="muted oc-res-meta">
                {b.nodeCount} 节点 · {b.stepCount} 步
              </div>
            </div>
            <Tooltip content="加为浏览器节点">
              <Button
                size="small"
                theme="borderless"
                icon={<Icon name="action-add" size={14} />}
                disabled={!flow}
                aria-label={`加为浏览器节点 ${b.name}`}
                onClick={() => addNode('browser', b.name)}
              />
            </Tooltip>
          </div>
        ))}
        {!shownBrowsers.length && (
          <div className="muted">{resources.browsers.length ? '（没有匹配的浏览器工作流）' : '（没有浏览器工作流）'}</div>
        )}
        <CliHints module="orchestrate" />
      </Card>

      <Card
        className="oc-canvas-card"
        title={
          <span className="bw-title">
            <span>画布</span>
            {flow && <span className="bw-title-name mono">{flow.name}</span>}
            {dirty && (
              <Tag size="small">
                未保存
              </Tag>
            )}
          </span>
        }
        headerExtraContent={
          <Space spacing={6} className="oc-toolbar">
            {order.length > 0 && <span className="muted oc-chain">链路: {order.join(' → ')}</span>}
            <Tooltip content="按链顺序竖直排列节点">
              <Button
                size="small"
                icon={<Icon name="action-listtree" size={14} />}
                disabled={!flow || !flow.nodes.length}
                onClick={() => flow && patchFlow(arrangeChain(flow))}
              >
                整理
              </Button>
            </Tooltip>
            <Button
              size="small"
              icon={<Icon name="action-save" size={14} />}
              loading={busy === 'save'}
              disabled={!flow || !dirty}
              onClick={() => void save()}
            >
              保存
            </Button>
            <Popconfirm
              title="运行这个编排？"
              content="会按链路依次运行脚本与浏览器工作流。"
              okText="运行"
              cancelText="取消"
              disabled={!flow}
              onConfirm={() => void run()}
            >
              <Button
                theme="solid"
                type="primary"
                size="small"
                icon={<Icon name="action-play" size={14} />}
                loading={busy === 'run'}
                disabled={!flow}
              >
                运行
              </Button>
            </Popconfirm>
            <Button
              size="small"
              type="danger"
              icon={<Icon name="action-trash" size={14} />}
              disabled={!flow || selBuiltin}
              title={selBuiltin ? '内置案例不可删除（保存后成为你的副本）' : '删除编排（可撤回）'}
              aria-label="删除编排"
              onClick={() => void removeFlow()}
            />
          </Space>
        }
      >
        {err && <Banner type="danger" description={err} closeIcon={null} style={{ marginBottom: 8 }} />}
        {/* 拖线过程中的提示浮在画布上，不占文档流，避免画布被顶下去导致拖线坐标错位 */}
        {hint && (
          <div className="oc-hint-overlay">
            <Banner type="warning" description={hint} onClose={() => setHint('')} />
          </div>
        )}
        {loading && (
          <div className="bw-loading">
            <Spin size="small" /> <span className="muted">读取编排…</span>
          </div>
        )}
        {!loading && !flow && (
          <Empty description="新建或选择一个编排，再从左侧资源面板加节点" style={{ margin: '40px 0' }} />
        )}
        {!loading && flow && (
          <Canvas
            key={flow.name}
            flow={flow}
            order={order}
            selected={nodeId}
            runById={runById}
            onSelect={setNodeId}
            onChange={patchFlow}
            onHint={setHint}
          />
        )}
        {!loading && flow && runRes && <RunPanel res={runRes} />}
      </Card>

      <Card className="oc-inspector" title="节点配置">
        {!node || !flow ? (
          <EmptyInspector />
        ) : (
          <NodeInspector
            key={node.id}
            node={node}
            flow={flow}
            resources={resources}
            onChange={(patch) => patchNode(node.id, patch)}
            onRemove={() => removeNode(node.id)}
          />
        )}
        {flow && (
          <div className="oc-flow-meta-form">
            <div className="oc-field">
              <span className="muted">描述</span>
              <Input
                size="small"
                value={flow.description ?? ''}
                placeholder="这条编排做什么"
                onChange={(v) => patchFlow({ ...flow, description: v })}
              />
            </div>
            <FlowVarsEditor flow={flow} onChange={(vars) => patchFlow({ ...flow, vars })} />
          </div>
        )}
      </Card>
    </SplitLayout>
  );
}
