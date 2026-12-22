// 项目自有 SVG 图标目录说明：所有面板图标以独立 .svg 文件存放在本目录，
// 由 index.tsx 以 `?raw` 汇总成 Icon 组件。新增图标 = 放一个 svg 文件 + 在
// ICONS 表里登记一行；不要在各页面散写 inline SVG 或文字符号。
declare module '*.svg?raw' {
  const content: string;
  export default content;
}
