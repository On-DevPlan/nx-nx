// E2E 的数据前置：每次跑测试都重建一个隔离的 home。
//
// 这里不是「清缓存」：NX_NX_HOME 决定了脚本、日志落在哪。
// 不复用上一次的 home，避免测试依赖上一次残留的状态。
import { cpSync, mkdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';

export default async function globalSetup() {
  const root = process.cwd();
  const home = join(root, '.e2e-home');
  rmSync(home, { recursive: true, force: true });
  mkdirSync(join(home, 'scripts'), { recursive: true });
  // NX_NX_SCRIPTS 是模板 helper 的来源（aliases / _ns / lib）与旧组迁移来源；
  // 服务脚本本身会落到 .e2e-home/.nx-nx/services/groups/<id>/scripts/ 下。
  cpSync(join(root, 'assets', 'scripts'), join(home, 'scripts'), { recursive: true });
  console.log('[e2e] 隔离数据目录已重建:', home);
}
