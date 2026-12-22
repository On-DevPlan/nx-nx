// 设置页：低频配置与数据目录，从侧栏脚部的齿轮进入（二级入口，返回回到原页面）。
//
// 与操作页分离：高频工作流（新建 / 脚本 / 浏览器 / 编排）不塞设置项；
// 这里只放「改一次就很少再动」的东西——浏览器默认模式、侧栏宽度复位、数据目录。
import { useStore } from '../../store.js';
import { VIEWS } from '../../registry.js';
import { Copyable } from '../../components/ui.jsx';
import { Icon } from '../../icons/index.js';

const MODE_OPTIONS = [
  { label: '跟随默认', value: 'auto', hint: '交给环境变量 / 启动参数 / 流程配置决定' },
  { label: '无头', value: 'headless', hint: '不弹浏览器窗口，适合后台跑' },
  { label: '有头', value: 'headed', hint: '弹出真实浏览器窗口，便于观察与扫码登录' },
] as const;

export default function SettingsView() {
  const { boot, ui, patchUi, sideLimits } = useStore();
  const prev = VIEWS.find((v) => v.id === ui.lastView && !v.hiddenInNav) || VIEWS[0];

  return (
    <div className="settings-page">
      <div className="settings-head">
        <button
          type="button"
          className="btn small ghost"
          onClick={() => patchUi({ view: prev?.id ?? 'create' })}
        >
          <Icon name="action-back" size={13} />
          返回{prev ? ` · ${prev.title}` : ''}
        </button>
      </div>

      <section className="settings-section" aria-label="浏览器默认运行模式">
        <div className="colhead">浏览器默认运行模式</div>
        <div className="settings-body">
          <div className="settings-seg" role="group" aria-label="浏览器默认运行模式">
            {MODE_OPTIONS.map((o) => {
              const active = ui.browserMode === o.value;
              return (
                <button
                  key={o.value}
                  type="button"
                  className={'btn small' + (active ? ' is-active' : '')}
                  aria-pressed={active}
                  title={o.hint}
                  onClick={() => patchUi({ browserMode: o.value })}
                >
                  {o.label}
                </button>
              );
            })}
          </div>
          <div className="muted settings-hint">
            与浏览器页顶部的模式开关是同一份选择（落 localStorage）；这里只是给它一个低频入口。
          </div>
        </div>
      </section>

      <section className="settings-section" aria-label="界面">
        <div className="colhead">界面</div>
        <div className="settings-body">
          <div className="settings-row">
            <div>
              <div className="settings-label">侧栏宽度</div>
              <div className="muted settings-hint">
                当前 {ui.sideOpen ? Math.round(ui.sideWidth) : 56}px · 默认 {sideLimits.def}px
                （也可直接拖拽侧栏右边界）
              </div>
            </div>
            <button
              type="button"
              className="btn small ghost"
              onClick={() => patchUi({ sideWidth: sideLimits.def, sideOpen: true })}
            >
              恢复默认宽度
            </button>
          </div>
          <div className="settings-row">
            <div>
              <div className="settings-label">侧栏展开状态</div>
              <div className="muted settings-hint">收起后只保留 56px 的图标轨道</div>
            </div>
            <button
              type="button"
              className="btn small ghost"
              onClick={() => patchUi({ sideOpen: !ui.sideOpen })}
            >
              {ui.sideOpen ? '收起为图标轨道' : '完全展开侧栏'}
            </button>
          </div>
        </div>
      </section>

      <section className="settings-section" aria-label="数据目录">
        <div className="colhead">数据目录</div>
        <div className="settings-body">
          <dl className="kv settings-kv">
            <div className="kv-row">
              <dt>版本</dt>
              <dd className="mono">{boot ? `${boot.app.name} v${boot.app.version}` : '未连接'}</dd>
            </div>
            <div className="kv-row">
              <dt>store</dt>
              <dd>
                <Copyable text={boot?.storePath || ''} className="mono">
                  {boot?.storePath || '—'}
                </Copyable>
              </dd>
            </div>
            <div className="kv-row">
              <dt>模板目录</dt>
              <dd>
                <Copyable text={boot?.templatesDir || ''} className="mono">
                  {boot?.templatesDir || '—'}
                </Copyable>
              </dd>
            </div>
          </dl>
          <div className="muted settings-hint">
            删除脚本 / 编排会移入数据目录下的 trash/（回收箱），提示条里给出完整路径与「撤回」按钮。
          </div>
        </div>
      </section>
    </div>
  );
}
