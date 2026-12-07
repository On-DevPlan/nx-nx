// client 执行器：逐个 import、调用 run(ctx)、记录结果。
// 从 main.js 拆出来，保持「唯一主控」只负责生命周期编排，业务执行细节独立可测。
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createHttp } from './http.js';
import { createLogger } from './log.js';

export async function runClients({ plan, logger, liveDir, runId, serverInfo, clientEnv, root }) {
  const results = [];
  for (const client of plan) {
    const label = client.version === 'latest' ? client.name : `${client.name}@${client.version}`;
    // 每个 client 一条独立日志，同时双写主控的 clients.log：
    // 按 client 看细节，按时间线看整轮，各取所需。
    const cLogger = createLogger({
      file: join(liveDir, 'logs', `${label.replace(/[^A-Za-z0-9._@-]/g, '_')}.log`),
      alsoFile: logger.file,
      scope: `client:${label}`,
      level: logger.level,
      mirror: logger.mirror,
    });
    cLogger.info(`开始 ${label}`);
    const started = Date.now();
    try {
      const mod = await import(`${pathToFileURL(client.file).href}?t=${Date.now()}`);
      const fn = mod.default || mod.run;
      if (typeof fn !== 'function') throw new Error('client 需要默认导出 async function run(ctx)');
      const value = await fn({
        env: clientEnv,
        root,
        logger: cLogger,
        http: createHttp({
          env: clientEnv,
          logger: cLogger,
          context: {
            client: { name: client.name, version: client.version },
            round: runId,
            serverPid: serverInfo.pid,
          },
        }),
        server: serverInfo,
        client,
      });
      const ms = Date.now() - started;
      results.push({ name: client.name, version: client.version, ok: true, ms, status: value?.status ?? null });
      cLogger.info(`完成 ${client.name} (${client.version}) ${ms}ms`);
    } catch (err) {
      const ms = Date.now() - started;
      results.push({ name: client.name, version: client.version, ok: false, ms, error: err.message });
      cLogger.error(`失败 ${client.name} (${client.version}) ${ms}ms: ${err.message}`);
      if (clientEnv.CONTINUE_ON_CLIENT_ERROR === false) break;
    }
  }
  return results;
}