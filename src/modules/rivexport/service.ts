// rivexport 模块门面：一条命令 = build 当前目录 → .rev → 浏览器上传到 rivexport.ltd。
//
// 两个阶段刻意分开成独立子操作（build / upload），dispatch 只是把它们串起来：
// 构建失败时不该去开浏览器；上传失败时 .rev 还在，重试上传不用重新构建。
import { existsSync } from 'node:fs';
import { spawn } from 'node:child_process';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { badInput } from '../../core/errors/index.js';
import { buildRev, type BuildResult } from '../../core/rivexport/build.js';
import { uploadRev, type UploadResult } from '../../core/rivexport/upload.js';
import {
  configPath,
  resolveConfig,
  type ConfigInput,
  type RivexportConfig,
} from '../../core/rivexport/config.js';

export interface DoctorCheck {
  name: string;
  ok: boolean;
  detail: string;
}

export type DispatchResult =
  | { op: 'config'; ok: true; config: RivexportConfig; configFile: string; configFileExists: boolean }
  | { op: 'doctor'; ok: boolean; checks: DoctorCheck[] }
  | { op: 'build'; ok: boolean; config: RivexportConfig; build: BuildResult }
  | { op: 'upload'; ok: boolean; config: RivexportConfig; upload: UploadResult }
  | {
      op: 'dispatch';
      ok: boolean;
      config: RivexportConfig;
      build?: BuildResult;
      upload?: UploadResult;
      error?: string;
    };

interface Ref extends ConfigInput {
  op?: string;
  noUpload?: boolean;
  workflow?: string;
}

function optsOf(ref: Ref) {
  return {
    project: ref.project,
    outDir: ref.outDir,
    rev: ref.rev,
    site: ref.site,
    email: ref.email,
    session: ref.session,
    riveBin: ref.riveBin,
    headless: ref.headless,
    timeoutMs: ref.timeoutMs,
  };
}

/** 版本探测：rive --version。超时 10s，失败不抛——doctor 自己会把它标红。 */
function riveVersion(bin: string): Promise<{ ok: boolean; text: string }> {
  return new Promise((resolvePromise) => {
    // 与 core/rivexport/build 一致：.js/.mjs 包装器用当前 node 执行（测试替身也走这条）。
    const isScript = /\.(mjs|cjs|js)$/i.test(bin);
    const child = isScript
      ? spawn(process.execPath, [bin, '--version'], { shell: false })
      : spawn(bin, ['--version'], { shell: false });
    let out = '';
    const timer = setTimeout(() => child.kill(), 10_000);
    child.stdout?.on('data', (d) => (out += String(d)));
    child.stderr?.on('data', (d) => (out += String(d)));
    child.on('error', (err) => {
      clearTimeout(timer);
      resolvePromise({ ok: false, text: String(err.message || err) });
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      resolvePromise({ ok: code === 0, text: out.trim() || `退出码 ${code}` });
    });
  });
}

export async function dispatch(op: string | undefined, ref: Ref): Promise<DispatchResult> {
  switch (op ?? 'dispatch') {
    case 'config': {
      const config = resolveConfig(optsOf(ref));
      const path = configPath();
      return { op: 'config', ok: true, config, configFile: path, configFileExists: existsSync(path) };
    }

    case 'doctor': {
      const config = resolveConfig(optsOf(ref));
      const checks: DoctorCheck[] = [];
      const ver = await riveVersion(config.riveBin);
      checks.push({
        name: 'rive CLI',
        ok: ver.ok,
        detail: ver.ok ? `${config.riveBin}（${ver.text}）` : `无法执行 ${config.riveBin}: ${ver.text}`,
      });
      let pw = false;
      // 与 core/browser/driver 同一套「可选依赖」策略：两个包名都试，
      // 用变量拼包名，TS 不会去解析一个可能没装的模块。
      for (const specifier of ['playwright', 'playwright-core']) {
        try {
          await import(specifier);
          pw = true;
          break;
        } catch {
          // 试下一个
        }
      }
      checks.push({
        name: 'Playwright',
        ok: pw,
        detail: pw ? '可加载（playwright / playwright-core）' : '未安装：pnpm add -D playwright',
      });
      const home = process.env.NX_NX_HOME ?? join(homedir(), '.nx-nx');
      const sessionDir = join(home, 'browser', 'sessions', config.session);
      const hasSession = existsSync(sessionDir);
      checks.push({
        name: '浏览器登录态',
        ok: true,
        detail: hasSession
          ? `复用会话 ${sessionDir}`
          : `会话 ${config.session} 尚未建立：首次会尝试用邮箱登录（${config.sources.email === 'workflow' ? '邮箱取自工作流默认' : '邮箱来源 ' + config.sources.email}）`,
      });
      checks.push({
        name: '项目目录',
        ok: existsSync(config.project),
        detail: config.project,
      });
      checks.push({
        name: '邮箱',
        ok: Boolean(config.email) || config.sources.email === 'workflow',
        detail: config.email
          ? `已配置（来源 ${config.sources.email}）`
          : '未显式配置：登录时会用工作流资源里的默认值；可用 --email / RIVEXPORT_EMAIL 覆盖',
      });
      return { op: 'doctor', ok: checks.every((c) => c.ok), checks };
    }

    case 'build': {
      const config = resolveConfig(optsOf(ref));
      const build = await buildRev({
        project: config.project,
        revPath: config.revPath,
        riveBin: config.riveBin,
        timeoutMs: config.timeoutMs,
      });
      return { op: 'build', ok: build.ok, config, build };
    }

    case 'upload': {
      const config = resolveConfig(optsOf(ref));
      const upload = await uploadRev({
        revPath: config.revPath,
        rivPath: config.rivPath,
        site: config.site,
        email: config.email,
        session: config.session,
        headless: ref.headless ?? config.headless,
        workflow: ref.workflow,
      });
      return { op: 'upload', ok: upload.ok, config, upload };
    }

    case 'dispatch': {
      const config = resolveConfig(optsOf(ref));
      const build = await buildRev({
        project: config.project,
        revPath: config.revPath,
        riveBin: config.riveBin,
        timeoutMs: config.timeoutMs,
      });
      if (!build.ok) {
        return { op: 'dispatch', ok: false, config, build, error: build.error };
      }
      if (ref.noUpload) {
        return { op: 'dispatch', ok: true, config, build };
      }
      const upload = await uploadRev({
        revPath: build.revPath,
        rivPath: config.rivPath,
        site: config.site,
        email: config.email,
        session: config.session,
        headless: ref.headless ?? config.headless,
        workflow: ref.workflow,
      });
      return {
        op: 'dispatch',
        ok: upload.ok,
        config,
        build,
        upload,
        error: upload.ok ? undefined : `上传阶段失败：${upload.result.error ?? '未知错误'}`,
      };
    }

    default:
      throw badInput(
        `未知 rivexport 子操作: ${op}（可用：dispatch | build | upload | config | doctor）`,
      );
  }
}

export function render(r: DispatchResult): string {
  switch (r.op) {
    case 'config': {
      const c = r.config;
      const src = r.config.sources;
      return [
        'rivexport 配置:',
        `  项目目录   ${c.project}（${src.project}）`,
        `  产物目录   ${c.outDir}（${src.outDir ?? 'default'}）`,
        `  .rev 输出  ${c.revPath}（${src.rev}）`,
        `  .riv 输出  ${c.rivPath}（随 .rev 同名）`,
        `  rive CLI   ${c.riveBin}（${src.riveBin}）`,
        `  站点       ${c.site}（${src.site}）`,
        `  邮箱       ${c.email ?? '（未显式配置，登录时用工作流默认）'}（${src.email}）`,
        `  会话       ${c.session}（${src.session}）`,
        `  模式       ${c.headless ? '无头' : '有头'}（${src.headless}）`,
        `  配置文件   ${r.configFile}${r.configFileExists ? '' : '（不存在，可选）'}`,
        '提示: 邮箱可用 --email / RIVEXPORT_EMAIL / 配置文件设置；本命令不会读取或保存密码。',
      ].join('\n');
    }
    case 'doctor': {
      const lines = [`${r.ok ? '✔' : '✘'} rivexport 自检:`];
      for (const c of r.checks) lines.push(`  ${c.ok ? '✔' : '✘'} ${c.name}: ${c.detail}`);
      return lines.join('\n');
    }
    case 'build': {
      if (!r.ok) {
        return [
          `✘ 构建失败: ${r.build.error}`,
          r.build.hint ? `  ${r.build.hint}` : '',
          r.build.stderr ? `  stderr: ${r.build.stderr.split('\n').slice(0, 8).join('\n  ')}` : '',
        ]
          .filter(Boolean)
          .join('\n');
      }
      return `✔ 已生成 .rev: ${r.build.revPath}（${(r.build.size / 1024).toFixed(1)} KB，${r.build.durationMs}ms）`;
    }
    case 'upload': {
      return renderUpload(r.upload);
    }
    case 'dispatch': {
      const lines: string[] = [];
      if (r.build?.ok) {
        lines.push(`✔ 构建: ${r.build.revPath}（${(r.build.size / 1024).toFixed(1)} KB，${r.build.durationMs}ms）`);
      } else if (r.build) {
        lines.push(`✘ 构建失败: ${r.build.error}`);
        if (r.build.hint) lines.push(`  ${r.build.hint}`);
      }
      if (r.upload) lines.push(renderUpload(r.upload));
      else if (r.ok) lines.push('— 已跳过上传（--no-upload）');
      if (r.ok && r.upload) {
        lines.push(`产物目录: ${r.config.outDir}（${r.config.revPath.split(/[\\/]/).pop()} + ${r.config.rivPath.split(/[\\/]/).pop()}）`);
      }
      return lines.join('\n');
    }
  }
}

function renderUpload(u: UploadResult): string {
  const lines = [
    `${u.ok ? '✔' : '✘'} 上传/转换: ${u.workflow} ← ${u.revPath}（${(u.size / 1024).toFixed(1)} KB，${u.durationMs}ms）`,
  ];
  if (u.ok) lines.push(`  下载: ${u.rivPath}（${(u.rivSize / 1024).toFixed(1)} KB）`);
  for (const node of u.result.nodes) {
    lines.push(`  ${node.status === 'ok' ? '✔' : '✘'} ${node.id} (${node.type})`);
    for (const s of node.browser?.steps ?? []) {
      lines.push(`      ${s.ok ? '✔' : '✘'} ${s.label ?? s.action}${s.detail ? ` — ${s.detail}` : ''}`);
    }
    if (node.detail) lines.push(`      ${node.detail}`);
  }
  if (u.hint) lines.push(`  ${u.hint}`);
  return lines.join('\n');
}
