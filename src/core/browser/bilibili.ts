// B 站评论分享链接的解析：把用户从 App 分享出来的链接归一成「能打开目标评论楼」的 URL。
//
// 分享链接形如：
//   https://www.bilibili.com/video/BV1CJUVz2EVj?comment_on=1&comment_root_id=327530264672&share_tag=s_i#reply327530264672
// 关键信息是 comment_root_id（或 hash 里的 #reply<id>）——带着它打开页面，B 站会把
// 该评论楼置顶到 #feed 第一项并高亮（spotlight）。评论正文本身在 open shadow DOM 里，
// 由 bilibili-comments 工作流用 Playwright 的 shadow-piercing 选择器操作。
import { join } from 'node:path';
import { badInput } from '../errors/index.js';

export interface BilibiliCommentTarget {
  /** 归一化后的导航 URL（保证带 comment_on=1 / comment_root_id / #reply<id>）。 */
  url: string;
  /** 根评论 id（评论楼的 root）。 */
  rootId: string;
  /** 视频 BV 号（链接里有就提取，没有则 undefined）。 */
  videoId?: string;
}

export function parseBilibiliCommentUrl(raw: string): BilibiliCommentTarget {
  const text = raw.trim();
  if (!text) throw badInput('缺少 B 站评论分享链接');
  let u: URL;
  try {
    u = new URL(text);
  } catch {
    throw badInput(`不是合法的 URL: ${raw}`);
  }
  if (u.protocol !== 'https:' && u.protocol !== 'http:') {
    throw badInput(`只支持 http(s) 链接: ${raw}`);
  }
  const host = u.hostname.toLowerCase();
  if (host !== 'bilibili.com' && !host.endsWith('.bilibili.com')) {
    throw badInput(`不是 B 站链接（期望 *.bilibili.com）: ${host}`);
  }
  let rootId = u.searchParams.get('comment_root_id')?.trim() ?? '';
  if (!rootId) {
    const m = /^#reply(\d+)/.exec(u.hash);
    if (m) rootId = m[1]!;
  }
  if (!/^\d+$/.test(rootId)) {
    throw badInput(
      '链接缺少评论楼 id：请使用带 comment_root_id 或 #reply<id> 的 B 站评论分享链接',
    );
  }
  u.searchParams.set('comment_on', '1');
  u.searchParams.set('comment_root_id', rootId);
  if (!/^#reply\d+/.test(u.hash)) u.hash = `#reply${rootId}`;
  const videoId = /\/video\/(BV[0-9A-Za-z]+)/.exec(u.pathname)?.[1];
  return { url: u.toString(), rootId, videoId };
}

/** 默认输出目录：相对 cwd 的 output/bilibili-<rootId>（每页截图与 manifest 落这里）。 */
export function defaultBilibiliOutDir(rootId: string): string {
  return join('output', `bilibili-${rootId}`);
}
