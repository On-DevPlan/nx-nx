# A05 · 浏览器自动化编排（browser）

> SOP：把一段浏览器操作序列化成一个节点，跑完能继续接下一个节点。
> 用本机 Chrome（`channel: chrome`），不下载浏览器包；Playwright 按需加载。

## 0. 什么时候用

| 场景 | 命令 |
| --- | --- |
| 看有哪些内置流程 | `nx-nx browser list` |
| 只看 JSON 结构对不对（不起浏览器） | `nx-nx browser validate --name <名>` |
| 看流程原文 | `nx-nx browser show --name <名>` |
| 跑流程 | `nx-nx browser run --name <名>` 或 `--file <路径>` |
| 覆盖流程里的变量 | `nx-nx browser run --name <名> --set email=me@example.com` |

`browser` 只有一条命令，`op` 是可选位置参数：`list` / `show` / `validate` / `run`（缺省 `run`）。

## 1. 工作流怎么串

`nodes` 是**有序数组**，按序执行；前一个节点把值写进变量袋，后一个用 `{{var}}` 读。

- `type: "browser"`：一次整段浏览器操作（登录/上传/点击都在这里面）。
- `type: "set"`：把 config 里的字面量写进变量袋，给后面节点用。
- `when`（节点或步骤上）：`{{var}}` 非空即执行；`{{var}} == value` / `!= value` 判定相等。

任一节点失败就停，报告里带失败步骤的详情。

## 2. 浏览器步骤（config.steps）

| action | 必填字段 | 作用 |
| --- | --- | --- |
| `open` | `url` | 导航 |
| `wait` | `selector` 或 `waitForMs` | 等元素出现/消失，或固定等待 |
| `fill` | `selector`, `value` | 填输入 |
| `click` | `selector` | 点击 |
| `upload` | `selector`, `files[]` | 直接给 `input[type=file]` 设文件（隐藏的也能设） |
| `select` | `selector`, `value` | 下拉选择 |
| `text` | `selector`, 可选 `as` | 读文本进变量 |
| `probe` | `selector`, 可选 `as` | 探测元素存在 → 变量写 `1`/`0`，配 `when` 做分支 |
| `snapshot` / `screenshot` | `path`（截图） | 记录页面快照 / 截图 |

选择器用 CSS；`button:has-text('转换')` 这类 Playwright 文本选择器也支持。
所有字符串字段都做 `{{var}}` 插值。

## 3. 内置案例：rivexport-convert

打开 <https://rivexport.ltd/> → `probe` 判断是否未登录 → 未登录则填邮箱并点「进入」 →
等 `input[type=file][accept=".rev"]` 出现 → 上传 `D:/tmp/export/sand-fill.rev` →
点 `button:has-text('转换')` 后**立即结束**（不等转换成功/失败）。

```bash
nx-nx browser run --name rivexport-convert
# 换账号或换文件：
nx-nx browser run --name rivexport-convert --set email=other@example.com,revFile=./x.rev
```

登录态靠 `config.session`（相对名）保留在 `~/.nx-nx/browser/sessions/<session>/`，
下一次运行同样是这个 session 就无需重复登录。

## 4. 写自己的流程

复制 `assets/browser/workflows/rivexport-convert.json` 改字段，或新建 JSON：

```jsonc
{
  "version": 1,
  "name": "my-flow",
  "vars": { "site": "https://example.com" },
  "nodes": [{
    "id": "n1", "type": "browser",
    "config": {
      "headless": true, "channel": "chrome", "timeout": 30000,
      "steps": [
        { "action": "open", "url": "{{site}}" },
        { "action": "click", "selector": "button.primary" }
      ]
    }
  }]
}
```

然后 `nx-nx browser validate --file ./my-flow.json && nx-nx browser run --file ./my-flow.json`。

## 5. 设计取舍

- 扁平节点序列而非 DAG：够用且序列化/回放简单；复杂分支用 `when` + `probe`。
- Playwright 是**可选运行依赖**：缺依赖时只在这一步报可操作的错，不影响 nx-nx 其他命令。
- 步骤形状参照 agent-browser 的 flow JSON（action + selector + value），插值参照 ruflo 的 `{{var}}`。
