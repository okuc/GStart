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

  it("复制路径：先还原成绝对路径，再写入剪贴板", async () => {
    vi.mocked(invoke).mockImplementation(async (cmd: string) => {
      if (cmd === "resolve_target_path") return "D:\\Program Files\\chrome.exe";
      return null;
    });
    render(<ShortcutItem shortcut={mockShortcut} />);
    fireEvent.contextMenu(screen.getByText("Chrome"));
    fireEvent.click(screen.getByText("复制目标路径"));
    await vi.waitFor(() => {
      expect(invoke).toHaveBeenCalledWith("resolve_target_path", { target: mockShortcut.target });
      expect(navigator.clipboard.writeText).toHaveBeenCalledWith("D:\\Program Files\\chrome.exe");
    });
  });

  it("打开所在目录：调用后端命令（打开并选中），不再前端截字符串", async () => {
    vi.mocked(invoke).mockResolvedValue(null);
    render(<ShortcutItem shortcut={mockShortcut} />);
    fireEvent.contextMenu(screen.getByText("Chrome"));
    fireEvent.click(screen.getByText("打开文件位置"));
    await vi.waitFor(() => {
      expect(invoke).toHaveBeenCalledWith("open_file_location", { target: mockShortcut.target });
    });
  });

  it("URL / 系统命令类型不显示「打开文件位置」（没有实体目录）", () => {
    const url = { ...mockShortcut, shortcutType: "url" as const };
    const { unmount } = render(<ShortcutItem shortcut={url} />);
    fireEvent.contextMenu(screen.getByText("Chrome"));
    expect(screen.queryByText("打开文件位置")).toBeNull();
    expect(screen.getByText("复制目标路径")).toBeInTheDocument();
    unmount();

    render(<ShortcutItem shortcut={{ ...mockShortcut, shortcutType: "command" as const }} />);
    fireEvent.contextMenu(screen.getByText("Chrome"));
    expect(screen.queryByText("打开文件位置")).toBeNull();
  });
});
