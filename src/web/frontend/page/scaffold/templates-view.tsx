// 模板列表视图：只看不建。`describe` 的输出在这里完整展示，
// 包括模板作者写的 README——写模板的人不必再单独维护一份文档站点。
//
// 必填 / 可选的呈现与新建项目面板同源（都走 option-form 的 splitOptions）：
// 一个视图说「可选项」却把必填项混在里面列出，用户没法判断哪些是非填不可的。
import { useEffect, useMemo, useState } from 'react';
import { Alert, Badge, Card, Empty, Tag } from 'antd';
import { CliHints } from '../../components/CliHints.js';
import { DragHandle, FilterBox, useDragSort, useListOrder } from '../../components/list.js';
import { useStore } from '../../store.jsx';
import { splitOptions } from './option-form.js';
import type { MODULES } from '../../../../runtime/registry.js';
import type { TypedClient } from '../../../../runtime/types/client.js';
import type { OptionSpec } from '../../../../core/templates.js';

type C = TypedClient<typeof MODULES>;
type DescribeResult = Awaited<ReturnType<C['template.describe']>>;

function OptionRows({ title, items }: { title: string; items: OptionSpec[] }) {
  if (!items.length) return null;
  return (
    <>
      <div className="opt-group-head">
        <span>{title}</span>
        <span className="opt-group-count">{items.length}</span>
      </div>
      {items.map((o) => (
        <div key={o.name} className="row">
          <div className="name mono">--{o.name}</div>
          <div className="desc">
            {o.label || o.name}
            {o.hint ? <span className="muted"> · {o.hint}</span> : null}
          </div>
          <div className="acts">
            <Tag>{o.type || 'string'}</Tag>
            {o.required ? <Tag color="#14161a">必填</Tag> : <Tag>选填</Tag>}
          </div>
        </div>
      ))}
    </>
  );
}

function OptionGroupList({ detail }: { detail: DescribeResult }) {
  const { required, optional } = splitOptions(detail.template.options || []);
  return (
    <div className="opt-list">
      <OptionRows title="必填" items={required} />
      <OptionRows title="可选" items={optional} />
    </div>
  );
}

export default function TemplatesView() {
  const { boot, client } = useStore();
  const [sel, setSel] = useState<string | null>(null);
  const [detail, setDetail] = useState<DescribeResult | null>(null);
  const [err, setErr] = useState('');
  const [query, setQuery] = useState('');

  useEffect(() => {
    if (!sel) {
      setDetail(null);
      return;
    }
    client['template.describe']({ id: sel })
      .then(setDetail)
      .catch((e: unknown) => setErr(String((e as { message?: string })?.message || e)));
  }, [sel, client]);

  const templates = boot?.templates || [];
  const kw = query.trim().toLowerCase();
  const filtered = useMemo(
    () =>
      templates.filter(
        (t) => !kw || t.id.toLowerCase().includes(kw) || t.name.toLowerCase().includes(kw) || (t.description || '').toLowerCase().includes(kw),
      ),
    [templates, kw],
  );
  const ids = useMemo(() => filtered.map((t) => t.id), [filtered]);
  const { orderedIds, setOrder } = useListOrder('nx-nx-order-templates', ids);
  const byId = useMemo(() => new Map(filtered.map((t) => [t.id, t])), [filtered]);
  const ordered = useMemo(
    () => orderedIds.map((id) => byId.get(id)).filter((t): t is (typeof filtered)[number] => Boolean(t)),
    [orderedIds, byId],
  );
  const sort = useDragSort(orderedIds, setOrder);

  return (
    <div className="create-grid">
      <Card
        size="small"
        title="模板"
        extra={<Badge count={filtered.length} showZero color="#8b9096" />}
      >
        <FilterBox
          value={query}
          onChange={setQuery}
          placeholder="筛选模板（名字 / 描述）"
          ariaLabel="筛选模板"
        />
        <div className="list-rows" role="list">
          {ordered.map((t) => (
            <div
              key={t.id}
              role="listitem"
              className={
                'list-row' +
                (t.id === sel ? ' is-active' : '') +
                (sort.dragging === t.id ? ' is-dragging' : '')
              }
              {...sort.dropProps(t.id)}
            >
              <DragHandle id={t.id} sort={sort} />
              <button
                type="button"
                className={'tpl-item' + (t.id === sel ? ' active' : '')}
                onClick={() => setSel(t.id === sel ? null : t.id)}
              >
                <span className="tpl-name">{t.name}</span>
                <span className="tpl-desc">{t.description}</span>
              </button>
            </div>
          ))}
        </div>
        {!ordered.length && (
          <Empty
            image={Empty.PRESENTED_IMAGE_SIMPLE}
            description={query.trim() ? '没有匹配的模板' : '暂无模板'}
            style={{ margin: '24px 0' }}
          />
        )}
        {boot?.templateErrors?.length ? (
          <Alert
            type="error"
            showIcon
            style={{ margin: 12 }}
            message={boot.templateErrors.map((e) => `${e.id}: ${e.message}`).join('；')}
          />
        ) : null}
      </Card>

      <Card size="small" title="选项">
        {!detail && <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="选一个模板查看" />}
        {detail && (
          <>
            <OptionGroupList detail={detail} />
            <CliHints module="template" />
          </>
        )}
      </Card>

      <Card size="small" title="说明">
        <div className="readme-body">
          {err && <div className="bad">{err}</div>}
          {!detail && <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="选一个模板查看" />}
          {detail && (
            <>
              <div className="snippet-box" style={{ marginBottom: 10 }}>
                <pre>{detail.template.id}</pre>
              </div>
              <div style={{ fontSize: 12, lineHeight: 1.7, whiteSpace: 'pre-wrap' }}>
                {detail.readme || '（这个模板还没有 README.md）'}
              </div>
            </>
          )}
        </div>
      </Card>
    </div>
  );
}
