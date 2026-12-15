import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

/** jsdom 不计算 flex 布局，这里以源码契约锁定「展开组撑满、后续分组贴底」的实现，
 *  防止日后有人改回 max-height 限高导致下方大片留白。 */
describe("GroupPanel 展开布局样式契约", () => {
  const css = readFileSync(resolve(process.cwd(), "src/components/layout/GroupPanel.scss"), "utf-8");

  it("分组列表是纵向 flex 容器", () => {
    const block = css.match(/\.group-list\s*\{([\s\S]*?)\}/)?.[1] ?? "";
    expect(block).toMatch(/display:\s*flex/);
    expect(block).toMatch(/flex-direction:\s*column/);
    expect(block).toMatch(/min-height:\s*0/);
  });

  it("折叠分组不伸缩，展开组弹性吃掉剩余高度", () => {
    const item = css.match(/\.group-item\s*\{([\s\S]*?)\n\}/)?.[1] ?? "";
    expect(item).toMatch(/flex:\s*0 0 auto/);
    expect(item).toMatch(/&\.expanded\s*\{[\s\S]*?flex:\s*1 1 auto/);
  });

  it("展开内容区自身占满并可滚动，不再有 300px 限高", () => {
    // 第一个 .group-content-stage 是组合选择器（.group-content, .group-content-stage），
    // 用 min-height 才定位到独立限高块
    const stages = Array.from(css.matchAll(/\.group-content-stage\s*\{([\s\S]*?)\n\}/g)).map((m) => m[1]);
    const stage = stages.find((b) => b.includes("min-height")) ?? "";
    expect(stage).toMatch(/flex:\s*1 1 auto/);
    expect(stage).toMatch(/min-height:\s*0/);
    expect(stage).toMatch(/overflow-y:\s*auto/);
    expect(css).not.toMatch(/max-height:\s*300px/);
  });

  it("网格图标视图行高按内容，不被撑满（align-content: start）", () => {
    // 容器被 flex 撑满高度时，若行轨道按比例拉伸，会出现两行各占一半、三行各占 1/3。
    // 锁定 view-large / view-small 都显式声明了 align-content: start。
    const block = css.match(/\.group-content,?\s*\.group-content-stage\s*\{([\s\S]*?)\n\}/)?.[1] ?? "";
    const large = block.match(/&\.view-large\s*\{([\s\S]*?)\n  \}/)?.[1] ?? "";
    const small = block.match(/&\.view-small\s*\{([\s\S]*?)\n  \}/)?.[1] ?? "";
    expect(large).toMatch(/align-content:\s*start/);
    expect(small).toMatch(/align-content:\s*start/);
  });

  it("二级分组标题条保持紧凑（padding 3px，字号 11px）", () => {
    // 11 个二级分组不应吃掉半个面板：标题条压紧到 ~22px。
    const header = css.match(/\.group-header\s*\{([\s\S]*?)\n\}/)?.[1] ?? "";
    expect(header).toMatch(/padding:\s*3px\s+8px/);
    const name = css.match(/\.group-name\s*\{([\s\S]*?)\n\}/)?.[1] ?? "";
    expect(name).toMatch(/font-size:\s*11px/);
  });
});
