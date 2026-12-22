// 一个步骤卡片：动作徽标 + 人话提示 + 标签 + 条件 + 字段键值 + 运行结果。
// 只负责渲染，不取数；数据来自 `browser dry`（插值后）与 `browser run`（结果）。
//
// 组件库：Semi UI Tag/Tooltip，与编排页同一套配色（动作 tone → 彩色标签/左条）。
import { Tag, Tooltip } from '@douyinfe/semi-ui';
import type { BrowserStep } from '../../../../core/browser/schema.js';
import type { StepReport } from '../../../../core/browser/driver.js';
import { STEP_FIELDS, formatStepValue, metaOf } from './step-meta.js';

const TONE_COLOR: Record<string, 'indigo' | 'blue' | 'green' | 'orange' | 'purple' | 'cyan' | 'grey'> = {
  navy: 'indigo',
  blue: 'blue',
  green: 'green',
  amber: 'orange',
  violet: 'purple',
  teal: 'cyan',
  slate: 'grey',
};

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
          <Tag className="bw-action" size="small" color={TONE_COLOR[meta.tone] ?? 'grey'}>
            {step.action}
          </Tag>
          {meta.hint && <span className="bw-step-hint muted">{meta.hint}</span>}
          {step.label && <span className="bw-step-label">{step.label}</span>}
          {step.when && (
            <Tooltip content="条件不满足时跳过本步骤">
              <Tag className="bw-when" size="small" color="orange">
                当 {step.when}
              </Tag>
            </Tooltip>
          )}
          <span className="bw-step-status">
            {result &&
              (skippedByWhen ? (
                <Tag size="small" color="grey">
                  跳过
                </Tag>
              ) : (
                <Tag size="small" color={result.ok ? 'green' : 'red'}>
                  {result.ok ? `ok · ${result.durationMs}ms` : '失败'}
                </Tag>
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
