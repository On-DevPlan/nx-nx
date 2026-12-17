// rivexport —— 一条命令把当前 rive 项目 build 成 .rev，再用浏览器自动化上传到
// https://rivexport.ltd/ 触发转换（快速分发）。
//
//   rivexport [dispatch] [--project <目录>] [--out-dir <产物目录>] [--email <RiveEdu 邮箱>]
//   rivexport build   ...      # 只构建
//   rivexport upload  ...      # 只上传已有的 .rev
//   rivexport config           # 看每个配置项的值与来源
//   rivexport doctor           # 自检 rive / playwright / 会话 / 项目目录
//
// 凭据：不接受密码参数，也不写任何凭据进仓库；邮箱走 --email / RIVEXPORT_EMAIL /
// ~/.nx-nx/rivexport.json，登录态走浏览器会话目录。
import { defineAction } from '../../../runtime/types/action.js';
import { badInput } from '../../../core/errors/index.js';
import * as service from '../service.js';

export default defineAction({
  id: 'rivexport.run',
  cli: ['rivexport'],
  http: ['POST', '/api/rivexport'],
  summary: '一条命令：build 当前 rive 项目为 .rev，并经浏览器上传 rivexport.ltd 触发转换',
  args: [
    {
      name: 'op',
      desc: '子操作：dispatch | build | upload | config | doctor（缺省 dispatch）',
      required: false,
    },
  ],
  flags: {
    project: { type: 'string', hint: 'rive 项目目录（默认当前目录）' },
    'out-dir': { type: 'string', hint: '产物目录（默认 <项目>/output；.rev 与 .riv 都放这里）' },
    rev: { type: 'string', hint: '.rev 输出路径（默认 <产物目录>/<项目名>.rev；.riv 同名替换扩展名）' },
    site: { type: 'string', hint: '上传站点（默认 https://rivexport.ltd/）' },
    email: { type: 'string', hint: 'RiveEdu 订单邮箱（也可用 RIVEXPORT_EMAIL）' },
    session: { type: 'string', hint: '浏览器会话名（默认 rivexport，复用登录态）' },
    'rive-bin': { type: 'string', hint: 'rive CLI 路径（默认 RIVE_BIN / ~/.rive/bin/rive）' },
    timeout: { type: 'number', hint: '构建超时毫秒（默认 300000）' },
    headed: { type: 'boolean', hint: '上传阶段有头模式（看到浏览器窗口，便于观察登录）' },
    headless: { type: 'boolean', hint: '上传阶段无头模式（默认）' },
    'no-upload': { type: 'boolean', hint: '只构建，不上传' },
    workflow: { type: 'string', hint: '上传+转换+下载用的浏览器工作流资源（默认 rivexport-dispatch）' },
  },
})(
  async (ctx, meta) => {
    if (ctx.headed && ctx.headless) throw badInput('--headed 与 --headless 只能二选一');
    const headless =
      ctx.headless === true || ctx.headed === false
        ? true
        : ctx.headed === true || ctx.headless === false
          ? false
          : undefined;
    const r = await service.dispatch(ctx.op, {
      project: ctx.project,
      outDir: ctx['out-dir'],
      rev: ctx.rev,
      site: ctx.site,
      email: ctx.email,
      session: ctx.session,
      riveBin: ctx['rive-bin'],
      timeoutMs: ctx.timeout,
      headless,
      noUpload: ctx['no-upload'],
      workflow: ctx.workflow,
    });
    if (!r.ok && meta?.transport === 'cli') process.exitCode = 1;
    return r;
  },
  (r) => service.render(r),
);
