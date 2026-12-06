#!/usr/bin/env node
// 仅 Windows 的 .cmd 启动用（mvn 就是 mvn.cmd）。
//
// 为什么需要这一层：
//   - 直接 spawn('mvn') → ENOENT；spawn('mvn.cmd') → EINVAL；
//     只有经 cmd.exe 才能跑。
//   - 但 cmd.exe 以 detached 方式启动时不会把 stdout/stderr 句柄传给真正的
//     子进程，server.log 会是空的；非 detached 的 cmd 又会在主控退出时被带走。
// 于是：主控 detached 启动本文件（node.exe，句柄继承正常），本文件用非 detached
// 的 cmd.exe 拉起真正的命令并 stdio: 'inherit'，同时保持自己活着——
// 主控退出后 supervisor 仍在，cmd / mvn 继续跑，日志继续写进同一个文件。
import { spawn } from 'node:child_process';

let spec = {};
try {
  spec = JSON.parse(process.argv[2] || '{}');
} catch {
  process.stderr.write('supervisor: 参数不是合法 JSON\n');
  process.exit(2);
}

const child = spawn(process.env.ComSpec || 'cmd.exe', ['/d', '/s', '/c', String(spec.line || '')], {
  cwd: process.cwd(),
  env: process.env,
  stdio: 'inherit',
  windowsHide: true,
  windowsVerbatimArguments: true,
});

child.once('error', (err) => {
  process.stderr.write(`supervisor: ${err.message}\n`);
  process.exit(1);
});
child.once('exit', (code, signal) => {
  process.exit(code ?? (signal ? 1 : 0));
});
for (const sig of ['SIGINT', 'SIGTERM']) {
  process.once(sig, () => {
    try {
      child.kill(sig);
    } catch {
      // 子进程已经退出
    }
  });
}
