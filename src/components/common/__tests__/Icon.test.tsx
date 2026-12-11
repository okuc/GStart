import { describe, it, expect } from "vitest";
import { render } from "@testing-library/react";
import Icon, { CATEGORY_ICONS, iconName } from "../Icon";

describe("Icon", () => {
  it("渲染出 svg 且使用当前文字色", () => {
    const { container } = render(<Icon name="monitor" size={18} />);
    const svg = container.querySelector("svg")!;
    expect(svg).toBeInTheDocument();
    expect(svg).toHaveAttribute("width", "18");
    expect(svg).toHaveAttribute("height", "18");
    expect(svg).toHaveAttribute("stroke", "currentColor");
    expect(svg).toHaveAttribute("fill", "none");
    // 有绘制内容，不会渲染成空白
    expect(svg.children.length).toBeGreaterThan(0);
  });

  it("每个候选图标都有绘制内容", () => {
    for (const name of CATEGORY_ICONS) {
      const { container, unmount } = render(<Icon name={name} />);
      const svg = container.querySelector("svg")!;
      expect(svg.children.length, `${name} 缺少图形`).toBeGreaterThan(0);
      unmount();
    }
  });

  it("路径数据非空，不会渲染成空白形状", () => {
    for (const name of CATEGORY_ICONS) {
      const { container, unmount } = render(<Icon name={name} />);
      const svg = container.querySelector("svg")!;
      const paths = Array.from(svg.querySelectorAll("path"));
      // 有 path 的图标，其 d 必须有实际指令（长度过短说明被写空）
      for (const p of paths) {
        const d = p.getAttribute("d") || "";
        expect(d.length, `${name} 的 path 数据为空`).toBeGreaterThan(5);
      }
      unmount();
    }
  });

  it("data-icon 可供测试断言", () => {
    const { container } = render(<Icon name="globe" />);
    expect(container.querySelector('[data-icon="globe"]')).toBeInTheDocument();
  });
});

describe("iconName", () => {
  it("解析新格式 i:<name>", () => {
    expect(iconName("i:monitor")).toBe("monitor");
    expect(iconName("i:package")).toBe("package");
  });

  it("兼容旧的 emoji 存储值", () => {
    expect(iconName("💻")).toBe("monitor");
    expect(iconName("📁")).toBe("folder");
    expect(iconName("🌐")).toBe("globe");
    expect(iconName("📦")).toBe("package");
    expect(iconName("📌")).toBe("pin");
  });

  it("空值或未知值回退到 pin", () => {
    expect(iconName(undefined)).toBe("pin");
    expect(iconName("")).toBe("pin");
    expect(iconName("i:not-exist")).toBe("pin");
    expect(iconName("随便什么")).toBe("pin");
  });
});
