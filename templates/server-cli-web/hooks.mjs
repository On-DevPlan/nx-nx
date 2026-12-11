// 模板钩子：生成器在「解析选项时」「生成前」与「生成完成后」调用。
//
// 为什么需要钩子：模板的某些选项值域依赖**运行环境**——比如可用端口。
// 写死在 template.json 里只能是过期数据。而 logo 这种二进制产物，
// 也该由模板自己产出，不该让通用生成器认识「图片」这个概念。
//
// 契约：默认导出 { options?, beforeGenerate?, skipFiles?, afterGenerate? }，
// 四者皆为可选、可 async。
import { join } from 'node:path';
import { generateAll, SCHEMES } from './files/tools/logo-gen/index.mjs';

// 家族端口起点：避开 7800/7866/7880 等已占用段
const PORT_START = 7920;

// `web: false` 时要整棵跳过的路径（模板相对路径，`files/` 下一层起算）。
//
// 原则：**只为前端存在**的东西才跳——
//   · src/web/            整棵 React 面板（页面 / 路由 / 组件 / 壳 / 生成的 apiclient）
//   · vite.config.ts      vite 只服务前端
//   · tsconfig.web.json   tsconfig.node.json 本来就 exclude src/web，不需要改
//   · scripts/dev.mjs     「一起起 vite + 后端」的启动器；没 vite 就退回 cli serve
//   · scripts/gen-api-client.mjs  产物写进 src/web/frontend/api/，没前端就没落点
//   · tools/logo-gen      只产面板 favicon（见 afterGenerate）
//   · 四个前端用例        nav-model / routes / api-client / registry 都直接读 src/web
//   · A01-加一个页面.md   前端专属流程；A02（加 action）照旧
// 后端、CLI、通用脚本、行数门禁、smoke 全部保留——「其他正常生成」。
const NO_WEB_SKIP = [
  'src/web',
  'vite.config.ts',
  'tsconfig.web.json',
  'scripts/dev.mjs',
  'scripts/gen-api-client.mjs',
  'tools/logo-gen',
  'tests/unit/nav-model.test.mjs',
  'tests/unit/routes.test.mjs',
  'tests/unit/api-client.test.mjs',
  'tests/unit/registry.test.mjs',
  '.claude/skills/dev-{{letters}}/references/A01-加一个页面.md',
];

export default {
  // 解析期：给「端口」这类选项补上探测出的建议值，
  // 面板据此把默认值填进输入框，CLI 用户则看到 hint。
  async options(ctx) {
    const [port, vitePort] = await ctx.probePorts({ start: PORT_START, count: 2 });
    return [
      {
        name: 'port',
        default: port,
        hint: `已探测空闲端口 ${port}（serve 用）`,
      },
      {
        name: 'vitePort',
        default: vitePort,
        hint: `已探测空闲端口 ${vitePort}（vite dev 用）`,
      },
      {
        name: 'scheme',
        hint: `撞色方案，可选: ${Object.keys(SCHEMES).join(' / ')}`,
      },
    ];
  },

  // 生成前：端口没填就补一个可用的。
  // 放在这一步而不是 options 里，是因为用户可能显式清空端口要求「随便给一个」。
  async beforeGenerate(vars, ctx) {
    // PROJECT_ROOT 是「skill 安装期」占位（安装时由 hooks.json 的 handler
    // 注入项目根路径）。生成期把它渲染成字面 {{PROJECT_ROOT}} 保留下来。
    const patch = { PROJECT_ROOT: '{{PROJECT_ROOT}}' };
    if (!vars.port) {
      const [p] = await ctx.probePorts({ start: PORT_START, count: 1 });
      patch.port = p;
    }
    if (!vars.vitePort) {
      const [v] = await ctx.probePorts({ start: PORT_START + 10, count: 1 });
      patch.vitePort = v;
    }
    return patch;
  },

  // 跳过清单：关掉前端时，把只为前端存在的文件整棵摘掉。
  // 在这里声明（而不是用 afterGenerate 事后删）的原因：生成器拿同一份清单算预览，
  // `--dry-run` 看到的就是最终产物，不会出现「预览有 web/、生成完却没有」的错位。
  skipFiles(vars) {
    return vars.web ? [] : NO_WEB_SKIP;
  },

  // 生成后：产出 logo 全套（svg + png + ico）到前端的静态目录。
  //
  // 刻意**不在模板里预置二进制 logo**：那样每次生成都是同一张图，
  // 而「图与项目名对不上」正是这个家族已经踩过的坑（两个仓库的图标
  // 来自不同批次的生成，肉眼可见不一致）。改成每次现算，从根上消除漂移。
  async afterGenerate(targetDir, vars) {
    // 没有前端就没有放 favicon 的地方：直接跳过，别凭空造一个 src/web 目录出来。
    if (!vars.web) return { note: '未生成前端（--no-web）：只产出 server + CLI，接口与测试照常' };
    return generateAll(
      join(targetDir, 'src', 'web', 'frontend', 'public'),
      vars.letters,
      vars.scheme || 'mars'
    );
  },
};
