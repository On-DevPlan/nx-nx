// client 示例：默认开启（config/clients.js 里 health: 1）。
// 它请求 PROBE_PATH，任何有探活端点的项目都能跑通；不需要就改成 0。
export const meta = {
  name: 'health',
  description: 'GET 探活路径 —— 用来确认 server 活着（默认 0，不参与启动）',
};

export default async function run(ctx) {
  const path = ctx.env.PROBE_PATH;
  const res = await ctx.http.get(path, { label: 'health' });
  ctx.logger.info(`health 成功: ${path} -> HTTP ${res.status}`);
  return res;
}
