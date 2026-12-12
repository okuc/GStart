import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import ShortcutItem from "../ShortcutItem";
import { useShortcutStore } from "../../../stores/shortcutStore";
import { invoke } from "@tauri-apps/api/core";

const mockShortcut = {
  id: "sc-1", name: "Chrome", target: "C:\\Program Files\\chrome.exe",
  shortcutType: "application" as const, groupId: "grp-1", runType: "normal" as const,
  sortOrder: 0, useCount: 5, createdAt: 1000,
};

describe("ShortcutItem", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    useShortcutStore.setState({
      shortcuts: [mockShortcut],
      viewMode: "large",
      searchResults: [],
      searchQuery: "",
    });
  });

  it("显示快捷方式名称", () => {
    render(<ShortcutItem shortcut={mockShortcut} />);
    expect(screen.getByText("Chrome")).toBeInTheDocument();
  });

  it("显示应用类型图标", () => {
    render(<ShortcutItem shortcut={mockShortcut} />);
    expect(document.querySelector('[data-icon="monitor"]')).toBeInTheDocument();
  });

  it("显示文件夹类型图标", () => {
    const folder = { ...mockShortcut, shortcutType: "folder" as const };
    render(<ShortcutItem shortcut={folder} />);
    expect(document.querySelector('[data-icon="folder"]')).toBeInTheDocument();
  });

  it("显示URL类型图标", () => {
    const url = { ...mockShortcut, shortcutType: "url" as const };
    render(<ShortcutItem shortcut={url} />);
    expect(document.querySelector('[data-icon="globe"]')).toBeInTheDocument();
  });

  it("右键显示上下文菜单", () => {
    render(<ShortcutItem shortcut={mockShortcut} />);
    fireEvent.contextMenu(screen.getByText("Chrome"));
    expect(screen.getByText("编辑")).toBeInTheDocument();
    expect(screen.getByText("以管理员身份运行")).toBeInTheDocument();
    expect(screen.getByText("打开文件位置")).toBeInTheDocument();
    expect(screen.getByText("删除")).toBeInTheDocument();
  });

  it("快捷方式可作为拖拽源", () => {
    render(<ShortcutItem shortcut={mockShortcut} />);
    const item = document.querySelector(".shortcut-item") as HTMLDivElement;
    expect(item.draggable).toBe(true);
  });

  it("tooltip显示完整信息", () => {
    render(<ShortcutItem shortcut={mockShortcut} />);
    const item = document.querySelector(".shortcut-item");
    expect(item).toHaveAttribute("title", "Chrome\n目标（绝对路径）：C:\\Program Files\\chrome.exe");
  });

  it("Ctrl 点击只触发选择，不启动程序", () => {
    const onSelect = vi.fn();
    render(<ShortcutItem shortcut={mockShortcut} onSelect={onSelect} />);
    fireEvent.click(screen.getByText("Chrome"), { ctrlKey: true });
    expect(onSelect).toHaveBeenCalledWith("sc-1", { ctrl: true, shift: false });
    expect(invoke).not.toHaveBeenCalledWith("launch_shortcut", expect.anything());
  });

  it("选中态渲染 selected 类名", () => {
    const { container } = render(<ShortcutItem shortcut={mockShortcut} selected />);
    expect(container.querySelector(".shortcut-item.selected")).toBeTruthy();
  });
});
