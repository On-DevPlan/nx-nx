// client 示例：一个请求一个文件。
//
// 契约：默认导出 async function run(ctx)。
// ctx.http 是 shared/http 绑好 host/port 的请求器 —— 每个请求都会自动写
// clients.log（请求行、响应行、失败行），所以业务文件里不需要自己打日志。
export const meta = {
  name: 'ping',
  description: 'GET /ping —— 最小业务请求示例（最新版）',
};

export default async function run(ctx) {
  const res = await ctx.http.get('/ping', { label: 'ping' });
  ctx.logger.info(`ping 成功: HTTP ${res.status}`);
  return res;
}
