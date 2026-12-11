/** 底部功能菜单的右侧子菜单定位。

 * 默认窗口只有 300px 宽，主菜单 + 子菜单两列放不下；先把主菜单整体左移，
 * 腾出的空间给子菜单。返回主菜单需要右移的量（CSS right）和子菜单锚点。
 */
export interface SubmenuLayout {
  shift: number;
  anchor: { left: number; bottom: number };
}

export function computeSubmenuLayout(
  viewportWidth: number,
  viewportHeight: number,
  wrapperRight: number,
  wrapperTop: number,
  menuWidth = 144,
  submenuWidth = 140,
  edge = 6,
): SubmenuLayout {
  const menuLeft = wrapperRight - menuWidth;
  const menuBottom = wrapperTop - 4;

  // 子菜单左边缘想贴住主菜单右边缘（重叠 4px，视觉上连成一体）
  const wantedLeft = wrapperRight - 4;
  const maxLeft = viewportWidth - submenuWidth - edge;
  const needShift = Math.max(0, wantedLeft - maxLeft);
  const allowedShift = Math.max(0, menuLeft - edge);
  const shift = Math.min(needShift, allowedShift);

  return {
    shift,
    anchor: {
      left: Math.min(wantedLeft - shift, maxLeft),
      bottom: Math.max(edge, viewportHeight - menuBottom),
    },
  };
}
