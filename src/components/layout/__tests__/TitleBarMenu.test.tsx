import { describe, expect, it, beforeEach, vi } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { invoke } from "@tauri-apps/api/core";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn(() => Promise.resolve()) }));

vi.mock("../../../stores/configStore", () => ({
  useConfigStore: () => ({
    opacity: 1,
    setOpacity: vi.fn(),
    dockPosition: "right",
    setDockPosition: vi.fn(),
  }),
}));
vi.mock("../../../stores/shortcutStore", () => ({
  useShortcutStore: () => ({
    searchQuery: "",
    setSearchQuery: vi.fn(),
    searchResults: [],
    searchShortcuts: vi.fn(),
    launchShortcut: vi.fn(),
  }),
}));

import TitleBar from "../TitleBar";

describe("TitleBar 设置菜单", () => {
  beforeEach(() => vi.clearAllMocks());

  it("点设置按钮展开，再点一次收起", () => {
    render(<TitleBar />);
    const btn = screen.getByTitle("设置");
    expect(document.querySelector(".titlebar-menu")).toBeNull();

    fireEvent.click(btn);
    expect(document.querySelector(".titlebar-menu")).toBeTruthy();

    fireEvent.click(btn);
    expect(document.querySelector(".titlebar-menu")).toBeNull();
  });

  it("菜单展开后，点击菜单外任意处自动收起", () => {
    render(<TitleBar />);
    fireEvent.click(screen.getByTitle("设置"));
    expect(document.querySelector(".titlebar-menu")).toBeTruthy();

    // 点击标题（菜单外）触发 document 的 mousedown 关闭逻辑
    fireEvent.mouseDown(screen.getByText("极速启动"));
    expect(document.querySelector(".titlebar-menu")).toBeNull();
  });

  it("点关闭按钮走后端 hide_main_window（收进托盘）", () => {
    render(<TitleBar />);
    fireEvent.click(screen.getByTitle("关闭"));
    // 前端 hide() 一旦被拒窗口就完全没反应，所以统一交给后端 ShowWindow
    expect(vi.mocked(invoke)).toHaveBeenCalledWith("hide_main_window");
  });

  it("点最小化按钮也走后端 hide_main_window，不再走系统 minimize", () => {
    render(<TitleBar />);
    fireEvent.click(screen.getByTitle("最小化到托盘"));
    // 最小化态会让 IsWindowVisible 仍为 true，中键 toggle 反向；统一收进托盘消除该状态
    expect(vi.mocked(invoke)).toHaveBeenCalledWith("hide_main_window");
  });
});
