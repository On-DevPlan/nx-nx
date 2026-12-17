// 「一条命令分发」的配置解析：从 命令行 > 环境变量 > ~/.nx-nx/rivexport.json > 缺省
// 依次取，并把「每个值从哪来」一起带回去——没有它，用户很难判断为什么用了某个邮箱。
//
// 凭据边界：本项目**不内置**任何站点账号。能填的只有：
//   - 站点邮箱（RiveEdu 订单邮箱）：命令行 --email / 环境变量 RIVEXPORT_EMAIL / 配置文件
//   - 浏览器登录态：会话目录（session，复用上次登录的 Chrome profile）
// 都不给时，upload 节点会用工作流里已有的默认变量（如果那份资源里有），
// 否则会在「等上传控件」这步失败并提示怎么补。
import { existsSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, isAbsolute, join, resolve } from 'node:path';
import { badInput } from '../errors/index.js';

export const DEFAULT_SITE = 'https://rivexport.ltd/';
export const CONFIG_ENV = 'NX_NX_RIVEXPORT_CONFIG';
export const EMAIL_ENV = 'RIVEXPORT_EMAIL';
export const RIVE_BIN_ENV = 'RIVE_BIN';

export interface RivexportConfig {
  project: string;
  revPath: string;
  site: string;
  email?: string;
  session: string;
  riveBin: string;
  headless: boolean;
  timeoutMs: number;
  /** 每个可配置项的来源（cli / env / file / default / workflow） */
  sources: Record<string, string>;
}

interface FileConfig {
  project?: string;
  rev?: string;
  site?: string;
  email?: string;
  session?: string;
  riveBin?: string;
  headless?: boolean;
  timeoutMs?: number;
}

export function configPath(): string {
  const env = process.env[CONFIG_ENV];
  if (env) return isAbsolute(env) ? env : resolve(process.cwd(), env);
  const home = process.env.NX_NX_HOME ?? join(homedir(), '.nx-nx');
  return join(home, 'rivexport.json');
}

function readFileConfig(): FileConfig {
  const path = configPath();
  if (!existsSync(path)) return {};
  try {
    const raw = JSON.parse(readFileSync(path, 'utf8')) as unknown;
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
      throw new Error('顶层必须是一个对象');
    }
    return raw as FileConfig;
  } catch (err) {
    throw badInput(`rivexport 配置解析失败: ${path}（${(err as Error).message}）`);
  }
}

/** 找 rive CLI：RIVE_BIN > ~/.rive/bin/rive(.exe) > PATH 里的 rive。 */
export function findRiveBin(explicit?: string): { bin: string; source: string } {
  if (explicit) return { bin: explicit, source: 'cli' };
  const env = process.env[RIVE_BIN_ENV];
  if (env) return { bin: env, source: 'env' };
  const home = homedir();
  for (const name of process.platform === 'win32' ? ['rive.exe', 'rive'] : ['rive', 'rive.exe']) {
    const p = join(home, '.rive', 'bin', name);
    if (existsSync(p)) return { bin: p, source: 'default' };
  }
  return { bin: 'rive', source: 'path' };
}

/** 默认 .rev 落点：数据目录下的 rivexport/exports，不往业务项目里写构建产物。 */
export function defaultRevPath(project: string): string {
  const home = process.env.NX_NX_HOME ?? join(homedir(), '.nx-nx');
  return join(home, 'rivexport', 'exports', basename(resolve(project)) + '.rev');
}

export interface ConfigInput {
  project?: string;
  rev?: string;
  site?: string;
  email?: string;
  session?: string;
  riveBin?: string;
  headless?: boolean;
  timeoutMs?: number;
}

export function resolveConfig(input: ConfigInput = {}): RivexportConfig {
  const file = readFileConfig();
  const sources: Record<string, string> = {};
  const pick = <T>(key: keyof ConfigInput, value: T | undefined, fallback: T, sourceFallback: string): T => {
    if (value !== undefined) {
      sources[key] = 'cli';
      return value;
    }
    const fromFile = file[key as keyof FileConfig] as T | undefined;
    if (fromFile !== undefined) {
      sources[key] = 'file';
      return fromFile;
    }
    sources[key] = sourceFallback;
    return fallback;
  };

  const project = resolve(pick('project', input.project, process.cwd(), 'cwd'));
  const revPath = resolve(pick('rev', input.rev, defaultRevPath(project), 'default'));
  const site = pick('site', input.site, DEFAULT_SITE, 'default');
  const session = pick('session', input.session, 'rivexport', 'default');

  // email 多一层环境变量：它是最常临时换的一项，且不该进配置文件以外的任何地方。
  let email = input.email;
  if (email !== undefined) sources.email = 'cli';
  else if (process.env[EMAIL_ENV]) {
    email = process.env[EMAIL_ENV];
    sources.email = 'env';
  } else if (file.email !== undefined) {
    email = file.email;
    sources.email = 'file';
  } else {
    sources.email = 'workflow';
  }

  const rive = findRiveBin(input.riveBin ?? file.riveBin);
  sources.riveBin = input.riveBin ? 'cli' : file.riveBin ? 'file' : rive.source;

  const headless = pick('headless', input.headless, true, 'default');
  const timeoutMs = pick('timeoutMs', input.timeoutMs, 300_000, 'default');

  if (!revPath.toLowerCase().endsWith('.rev')) {
    throw badInput(`.rev 输出路径必须以 .rev 结尾: ${revPath}`);
  }

  return {
    project,
    revPath,
    site,
    email,
    session,
    riveBin: rive.bin,
    headless,
    timeoutMs,
    sources,
  };
}
