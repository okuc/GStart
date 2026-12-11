import { describe, expect, it, beforeEach, vi } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";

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
});
