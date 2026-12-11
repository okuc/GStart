import { describe, expect, it } from "vitest";
import { computeSubmenuLayout } from "../menuLayout";

describe("computeSubmenuLayout", () => {
  it("默认 300px 窗口：主菜单左移腾出右侧两列空间", () => {
    const { shift, anchor } = computeSubmenuLayout(300, 600, 294, 568);
    expect(shift).toBe(136);
    expect(anchor.left).toBe(154);
    expect(anchor.bottom).toBe(36);
    // 主菜单左边缘 294 - 144 - 136 = 14，子菜单右边缘 154 + 140 = 294
    expect(294 - 144 - shift).toBeGreaterThanOrEqual(6);
    expect(anchor.left + 140).toBeLessThanOrEqual(300 - 6);
  });

  it("窗口更宽时同样把两列放到右边界内", () => {
    const r = computeSubmenuLayout(900, 600, 894, 568);
    // 主菜单仍贴右边界，所以依然要左移 136px 给子菜单让位
    expect(r.shift).toBe(136);
    expect(r.anchor.left).toBe(754);
    expect(r.anchor.left + 140).toBeLessThanOrEqual(900 - 6);
  });

  it("极窄窗口最多挪到贴左边界，子菜单仍完整可见", () => {
    const { shift, anchor } = computeSubmenuLayout(260, 500, 254, 468);
    expect(254 - 144 - shift).toBeGreaterThanOrEqual(6);
    expect(anchor.left).toBeGreaterThanOrEqual(0);
    expect(anchor.left + 140).toBeLessThanOrEqual(260 - 6);
  });
});
