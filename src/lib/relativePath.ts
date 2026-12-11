/**
 * 相对目标路径解析（与后端 src-tauri/src/paths.rs 的约定一致）。
 *
 * 目标以 `./` 开头 = 相对「基准目录」（VStart 安装目录）；
 * 其他值（绝对路径 / URL / 系统命令 / 内置项）原样返回。
 *
 * 后端在启动快捷方式时已经做了一次解析；这里主要是给前端在
 * 「提取图标 / 浏览文件 / 手动校验」等需要用真实路径的场合使用。
 */
export function resolveRelativePath(target: string, baseDir: string): string {
  const trimmed = target.trimStart();
  if (!trimmed.startsWith("./")) return target;
  if (!baseDir.trim()) return target; // 基准目录没配好时保留原值，交由调用方报错

  const rest = trimmed.slice(2).replace(/^[/\\]+/, "").replace(/\//g, "\\");
  const base = baseDir.trim().replace(/[/\\]+$/, "");
  return rest ? `${base}\\${rest}` : base;
}

/** 目标是否为相对路径存储值 */
export function isRelativeTarget(target: string): boolean {
  return target.trimStart().startsWith("./");
}
