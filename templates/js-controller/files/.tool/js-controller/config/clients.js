// client 开关 —— 日常只改 0 / 1。
//
// key: client名@版本；版本就是 clients/<名字>/<文件名>.js 的文件名。
//   1 = server 探活成功后执行
//   0 = 跳过
//
// 每次 node main.js 都会扫一遍 clients/，新版本自动补一行（默认 0）。
// old* 开头的文件是归档版本，不登记进这里；临时回跑用 --client <名字>@old<版本>。
export const clients = {
  'health@latest': 1,
  'ping@latest': 0,
  'ping@v1': 0,
};

// 执行顺序。没写进来的 key 按名字排在后面。
export const order = ['health@latest', 'ping@latest', 'ping@v1'];
