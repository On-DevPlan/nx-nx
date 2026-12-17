// 一个步骤卡片：动作徽标 + 人话提示 + 标签 + 条件 + 字段键值 + 运行结果。
// 只负责渲染，不取数；数据来自 `browser dry`（插值后）与 `browser run`（结果）。
import { Badge, Tag, Tooltip } from 'antd';
import type { BrowserStep } from '../../../../core/browser/schema.js';
import type { StepReport } from '../../../../core/browser/driver.js';
import { STEP_FIELDS, formatStepValue, metaOf } from './step-meta.js';

export interface StepCardProps {
  index: number;
  step: BrowserStep;
  result?: StepReport;
  /** 所属节点被条件跳过时，整组步骤显示为暗色 */
  dimmed?: boolean;
}

export function StepCard({ index, step, result, dimmed }: StepCardProps) {
  const meta = metaOf(step.action);
  const record = step as unknown as Record<string, unknown>;
  const rows = STEP_FIELDS.filter((f) => record[f.key] !== undefined && record[f.key] !== '').map(
    (f) => ({ label: f.label, value: formatStepValue(record[f.key]) }),
  );
  const skippedByWhen = result ? (result.detail ?? '').includes('条件不满足') : false;
  const failed = Boolean(result && !result.ok);

  return (
    <div
      className={
        'bw-step tone-' +
        meta.tone +
        (dimmed ? ' is-dim' : '') +
        (failed ? ' is-failed' : '') +
        (skippedByWhen ? ' is-skipped' : '')
      }
    >
      <div className="bw-step-rail">
        <span className="bw-step-no">{index + 1}</span>
      </div>
      <div className="bw-step-body">
        <div className="bw-step-head">
          <Tag className="bw-action">{step.action}</Tag>
          {meta.hint && <span className="bw-step-hint muted">{meta.hint}</span>}
          {step.label && <span className="bw-step-label">{step.label}</span>}
          {step.when && (
            <Tooltip title="条件不满足时跳过本步骤">
              <Tag className="bw-when">当 {step.when}</Tag>
            </Tooltip>
          )}
          <span className="bw-step-status">
            {result &&
              (skippedByWhen ? (
                <Badge status="default" text="跳过" />
              ) : (
                <Badge
                  status={result.ok ? 'success' : 'error'}
                  text={result.ok ? `ok · ${result.durationMs}ms` : '失败'}
                />
              ))}
          </span>
        </div>

        {rows.length > 0 && (
          <div className="bw-kv-list">
            {rows.map((row) => (
              <div className="bw-kv" key={row.label}>
                <span className="bw-k">{row.label}</span>
                <code className="bw-v">{row.value}</code>
              </div>
            ))}
          </div>
        )}

        {result?.detail && !skippedByWhen && (
          <div className={'bw-detail' + (result.ok ? '' : ' bad')}>{result.detail}</div>
        )}
      </div>
    </div>
  );
}
