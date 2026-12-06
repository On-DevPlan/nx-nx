// server 启动脚本（当前版本）。
//
// 默认用 mvn 起 Spring Boot；企业内网没有 npm 依赖也能跑，因为这里只描述命令，
// 真正拉起子进程的是 main.js（shared/process.js）。
//
// 要换命令：
//   1. 直接改下面 command / args（推荐，跟着 git 走）
//   2. 或留空 command，用 config/env.js 的 SERVER_CMD / SERVER_ARGS 临时覆盖
//
// 历史版本：同目录下放 v1.js / v2.js，运行时用 --server-version v1 指定。
import { fileURLToPath } from 'node:url';
import { env } from '../config/env.js';

export const meta = {
  name: 'spring-boot',
  description: 'mvn spring-boot:run；端口与探活路径来自 config/env.js',
};

export default function serverSpec() {
  // server/latest.js → ../.. = .tool/js-controller → ../../.. = 项目根
  const projectRoot = fileURLToPath(new URL('../../../', import.meta.url));
  // 自定义 command 时不要再塞 mvn 的默认参数：两者必须成对。
  const custom = Boolean(env.SERVER_CMD);
  return {
    command: env.SERVER_CMD || 'mvn',
    args: env.SERVER_ARGS.length ? env.SERVER_ARGS : custom ? [] : ['-q', 'spring-boot:run'],
    cwd: env.SERVER_CWD || projectRoot,
    port: env.PORT,
    probePath: env.PROBE_PATH,
    startupTimeoutMs: env.STARTUP_TIMEOUT_MS,
  };
}
