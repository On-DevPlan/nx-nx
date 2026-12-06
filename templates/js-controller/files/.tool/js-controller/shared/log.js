// 统一日志：一轮一个文件，每行带时间 / 级别 / 作用域。
// 不引第三方库——企业内网项目经常装不了依赖，node 内置模块就够。
import { appendFileSync, mkdirSync } from 'node:fs';
import { dirname } from 'node:path';

const LEVELS = { debug: 10, info: 20, warn: 30, error: 40 };

export function stamp() {
  return new Date().toISOString();
}

export function formatLine(level, scope, message) {
  return `${stamp()} ${level.toUpperCase().padEnd(5)} [${scope}] ${message}\n`;
}

/**
 * 创建一个写文件的 logger。file 为空时只打控制台。
 * alsoFile 用于「每个 client 自己的日志 + 主控汇总日志」双写——一条请求同时进
 * logs/<client>.log 与 clients.log，排查时既能按 client 看，也能按时间线看。
 * child(name) 复用同一组文件，只换作用域。
 */
export function createLogger({ file, alsoFile, scope = 'main', level = 'info', mirror = true } = {}) {
  const min = LEVELS[level] ?? LEVELS.info;
  const files = [file, alsoFile].filter(Boolean);
  for (const f of files) mkdirSync(dirname(f), { recursive: true });

  const write = (name, message) => {
    if (LEVELS[name] < min) return;
    const line = formatLine(name, scope, message);
    for (const f of files) appendFileSync(f, line, 'utf8');
    if (mirror) process.stdout.write(line);
  };

  // 原样写一段多行文本（不加时间戳前缀）。HTTP 请求/响应块必须能整段复制，
  // 每一行都插前缀会让人没法直接粘到 curl / 复现工具里。
  const block = (text) => {
    const chunk = String(text).endsWith('\n') ? String(text) : `${text}\n`;
    for (const f of files) appendFileSync(f, chunk, 'utf8');
    if (mirror) process.stdout.write(chunk);
  };

  return {
    file,
    alsoFile,
    scope,
    level,
    mirror,
    debug: (m) => write('debug', m),
    info: (m) => write('info', m),
    warn: (m) => write('warn', m),
    error: (m) => write('error', m),
    block,
    child: (name) => createLogger({ file, alsoFile, scope: `${scope}:${name}`, level, mirror }),
  };
}
