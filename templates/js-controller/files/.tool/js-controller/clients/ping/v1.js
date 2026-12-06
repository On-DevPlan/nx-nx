// ping 的历史版本（v1）。默认不会被跑到：latest.js 才是默认版本。
//
//   node main.js --client ping@v1
//
// 版本就是同目录下的文件名，没有构建、没有注册表。
export const meta = {
  name: 'ping',
  version: 'v1',
  description: 'GET /ping?version=1 —— 保留一个历史版本做可追溯示例',
};

export default async function run(ctx) {
  const res = await ctx.http.get('/ping?version=1', { label: 'ping@v1' });
  ctx.logger.info(`v1 请求完成: HTTP ${res.status}`);
  return res;
}
