// 工作流编排画布（参考 coze 工作流编辑器的三栏形态）：
//   左「编排列表」/「资源面板」：脚本与浏览器工作流都是可加成节点的资源
//   中「画布」：React Flow 节点图，可拖动 / 缩放 / 平移 / 从端口拖线
//   右「节点配置」：所选节点的资源引用与参数；流程变量与描述在下方常驻
//
// 执行语义是**单链**：连线顺序就是运行顺序；分支由脚本自己写，画布不假装支持 DAG。
// 连线的合法性统一交给 core/orchestrate/graph.ts 判定，这里只负责把原因展示出来。
import { useCallback, useEffect, useMemo, useState } from 'react';
import { Alert, Badge, Button, Card, Empty, Input, Popconfirm, Space, Spin, Tag, Tooltip } from 'antd';
import {
  ApartmentOutlined,
  DeleteOutlined,
  PlayCircleOutlined,
  PlusOutlined,
  ReloadOutlined,
  SaveOutlined,
  SearchOutlined,
} from '@ant-design/icons';
import { CliHints } from '../../components/CliHints.js';
import { useStore } from '../../store.js';
import type { DispatchResult, Resources } from '../../../../modules/orchestrate/service.js';
import type { Orchestration, OrchestrationNode } from '../../../../core/orchestrate/schema.js';
import {
  addNode as addNodeToFlow,
  arrangeChain,
  connectEdge,
  moveNode,
  nextNodeId,
  nextNodePosition,
  removeEdge,
  removeNode as removeNodeFromFlow,
} from '../../../../core/orchestrate/graph.js';
import { Canvas } from './canvas.js';
import { EmptyInspector, NodeInspector } from './inspector.js';
import { FlowVarsEditor } from './vars-panel.js';
import { RunPanel } from './run-panel.js';
import { chainOf, errMsg, type NodeRun, type RunRes } from './shared.js';

type ListRes = Extract<DispatchResult, { op: 'list' }>;

/** 编排可能串多个浏览器工作流，前端默认 30s 远不够。 */
const RUN_TIMEOUT_MS = 900_000;

export default function OrchestrateView() {
  const { client } = useStore();
  const [flows, setFlows] = useState<ListRes['items']>([]);
  const [resources, setResources] = useState<Resources>({ scripts: [], browsers: [] });
  const [sel, setSel] = useState<string | null>(null);
  const [flow, setFlow] = useState<Orchestration | null>(null);
  const [nodeId, setNodeId] = useState<string | null>(null);
  const [newName, setNewName] = useState('');
  const [q, setQ] = useState('');
  const [dirty, setDirty] = useState(false);
  const [err, setErr] = useState('');
  const [hint, setHint] = useState('');
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState<'' | 'save' | 'run'>('');
  const [runRes, setRunRes] = useState<RunRes | null>(null);
  const [nonce, setNonce] = useState(0);

  const load = useCallback(async () => {
    const [list, res] = await Promise.all([
      client['orchestrate.run']({ op: 'list' }),
      client['orchestrate.run']({ op: 'resources' }),
    ]);
    if (list.op === 'list') {
      setFlows(list.items);
      setSel((prev) => prev ?? list.items[0]?.name ?? null);
    }
    if (res.op === 'resources') setResources(res.resources);
  }, [client]);

  useEffect(() => {
    setErr('');
    load().catch((e) => setErr(errMsg(e)));
  }, [load, nonce]);

  useEffect(() => {
    if (!sel) {
      setFlow(null);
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
  }, [client, sel, nonce]);

  const patchFlow = (next: Orchestration) => {
    setFlow(next);
    setDirty(true);
    setRunRes(null);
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

  /** 画布上从端口拖出的连线：单链约束由 core 判定，失败原因原样展示。 */
  const connect = (from: string, to: string) => {
    if (!flow) return;
    try {
      patchFlow(connectEdge(flow, from, to));
      setHint('');
    } catch (e) {
      setHint(errMsg(e));
    }
  };

  const disconnect = (from: string, to: string) => {
    if (!flow) return;
    patchFlow(removeEdge(flow, from, to));
    setHint('');
  };

  const dragNode = (id: string, x: number, y: number) => {
    if (!flow) return;
    patchFlow(moveNode(flow, id, x, y));
  };

  const createFlow = async () => {
    const name = newName.trim();
    if (!name) return;
    setErr('');
    try {
      const body: Orchestration = { version: 1, name, description: '', vars: {}, nodes: [], edges: [] };
      await client['orchestrate.run']({ op: 'save', name, text: JSON.stringify(body) });
      setNewName('');
      setSel(name);
      setNonce((n) => n + 1);
    } catch (e) {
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
    try {
      await client['orchestrate.run']({ op: 'remove', name: flow.name });
      setSel(null);
      setFlow(null);
      setNonce((n) => n + 1);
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

  return (
    <div className="oc-grid">
      <Card
        className="oc-flows"
        size="small"
        title="编排"
        extra={
          <Tooltip title="刷新列表与资源">
            <Button size="small" icon={<ReloadOutlined />} onClick={() => setNonce((n) => n + 1)} />
          </Tooltip>
        }
      >
        <Space.Compact style={{ width: '100%', marginBottom: 8 }}>
          <Input
            size="small"
            placeholder="新编排名（字母/数字/-_）"
            value={newName}
            onChange={(e) => setNewName(e.target.value)}
            onPressEnter={() => void createFlow()}
          />
          <Button size="small" icon={<PlusOutlined />} onClick={() => void createFlow()}>
            新建
          </Button>
        </Space.Compact>
        {flows.map((f) => (
          <button
            key={f.name}
            className={'tpl-item' + (f.name === sel ? ' active' : '')}
            onClick={() => setSel(f.name)}
          >
            <div className="tpl-name">
              {f.name}
              {f.builtin && (
                <Tag color="gold" style={{ marginLeft: 6 }}>
                  内置案例
                </Tag>
              )}
            </div>
            <div className="tpl-desc muted">{f.error ? `✘ ${f.error}` : f.description || '（无描述）'}</div>
            <div className="muted oc-flow-meta">
              {f.nodeCount} 节点 · {f.edgeCount} 连线
            </div>
          </button>
        ))}
        {!flows.length && (
          <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="暂无编排" style={{ margin: '16px 0' }} />
        )}
      </Card>

      <Card
        className="oc-res"
        size="small"
        title="资源"
        extra={<Badge count={resources.scripts.length + resources.browsers.length} color="#8b9096" />}
      >
        <Input
          size="small"
          allowClear
          prefix={<SearchOutlined />}
          placeholder="筛资源（名称 / 描述）"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          style={{ marginBottom: 8 }}
        />
        <div className="oc-res-head">
          <Tag color="blue">脚本</Tag>
          <span className="muted">点 + 加为节点</span>
        </div>
        {shownScripts.map((s) => (
          <div className="oc-res-item" key={'s-' + s.name}>
            <div className="oc-res-main">
              <div className="oc-res-name mono">{s.name}</div>
              <div className="oc-res-desc muted">{s.description || s.usage || '（无描述）'}</div>
            </div>
            <Tooltip title="加为脚本节点">
              <Button
                size="small"
                type="text"
                icon={<PlusOutlined />}
                disabled={!flow}
                onClick={() => addNode('script', s.name)}
              />
            </Tooltip>
          </div>
        ))}
        {!shownScripts.length && (
          <div className="muted">{resources.scripts.length ? '（没有匹配的脚本）' : '（没有可运行的脚本）'}</div>
        )}

        <div className="oc-res-head" style={{ marginTop: 12 }}>
          <Tag color="green">浏览器自动化</Tag>
          <span className="muted">点 + 加为节点</span>
        </div>
        {shownBrowsers.map((b) => (
          <div className="oc-res-item" key={'b-' + b.name}>
            <div className="oc-res-main">
              <div className="oc-res-name mono">
                {b.name} <Tag className="bw-format">{b.format.toUpperCase()}</Tag>
              </div>
              <div className="oc-res-desc muted">{b.description || '（无描述）'}</div>
              <div className="muted oc-res-meta">
                {b.nodeCount} 节点 · {b.stepCount} 步
              </div>
            </div>
            <Tooltip title="加为浏览器节点">
              <Button
                size="small"
                type="text"
                icon={<PlusOutlined />}
                disabled={!flow}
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
        size="small"
        title={
          <span className="bw-title">
            <span>画布</span>
            {flow && <span className="bw-title-name mono">{flow.name}</span>}
            {dirty && <Tag color="orange">未保存</Tag>}
          </span>
        }
        extra={
          <Space size={6} className="oc-toolbar">
            {order.length > 0 && <span className="muted oc-chain">链路: {order.join(' → ')}</span>}
            <Tooltip title="按链顺序竖直排列节点">
              <Button
                size="small"
                icon={<ApartmentOutlined />}
                disabled={!flow || !flow.nodes.length}
                onClick={() => flow && patchFlow(arrangeChain(flow))}
              >
                整理
              </Button>
            </Tooltip>
            <Button
              size="small"
              icon={<SaveOutlined />}
              loading={busy === 'save'}
              disabled={!flow || !dirty}
              onClick={() => void save()}
            >
              保存
            </Button>
            <Popconfirm
              title="运行这个编排？"
              description="会按链路依次运行脚本与浏览器工作流。"
              okText="运行"
              cancelText="取消"
              disabled={!flow}
              onConfirm={() => void run()}
            >
              <Button type="primary" size="small" icon={<PlayCircleOutlined />} loading={busy === 'run'} disabled={!flow}>
                运行
              </Button>
            </Popconfirm>
            <Popconfirm
              title="删除这个编排？"
              okText="删除"
              cancelText="取消"
              disabled={!flow || selBuiltin}
              onConfirm={() => void removeFlow()}
            >
              <Button
                size="small"
                danger
                icon={<DeleteOutlined />}
                disabled={!flow || selBuiltin}
                title={selBuiltin ? '内置案例不可删除（保存后成为你的副本）' : undefined}
              />
            </Popconfirm>
          </Space>
        }
      >
        {err && <Alert type="error" showIcon message={err} style={{ marginBottom: 8 }} />}
        {hint && (
          <Alert
            type="warning"
            showIcon
            closable
            message={hint}
            onClose={() => setHint('')}
            style={{ marginBottom: 8 }}
          />
        )}
        {loading && (
          <div className="bw-loading">
            <Spin size="small" /> <span className="muted">读取编排…</span>
          </div>
        )}
        {!loading && !flow && (
          <Empty
            image={Empty.PRESENTED_IMAGE_SIMPLE}
            description="新建或选择一个编排，再从左侧资源面板加节点"
            style={{ margin: '40px 0' }}
          />
        )}
        {!loading && flow && (
          <Canvas
            flow={flow}
            order={order}
            selected={nodeId}
            runById={runById}
            onSelect={setNodeId}
            onMove={dragNode}
            onConnect={connect}
            onRemoveNode={removeNode}
            onRemoveEdge={disconnect}
          />
        )}
        {!loading && flow && runRes && <RunPanel res={runRes} />}
      </Card>

      <Card size="small" className="oc-inspector" title="节点配置">
        {!node || !flow ? (
          <EmptyInspector />
        ) : (
          <NodeInspector
            key={node.id}
            node={node}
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
                onChange={(e) => patchFlow({ ...flow, description: e.target.value })}
              />
            </div>
            <FlowVarsEditor flow={flow} onChange={(vars) => patchFlow({ ...flow, vars })} />
          </div>
        )}
      </Card>
    </div>
  );
}
