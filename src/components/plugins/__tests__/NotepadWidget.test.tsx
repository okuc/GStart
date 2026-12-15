import { describe, it, expect, vi, beforeEach } from "vitest";
import { act, render, screen, fireEvent } from "@testing-library/react";
import { invoke } from "@tauri-apps/api/core";
import NotepadWidget from "../NotepadWidget";

describe("NotepadWidget", () => {
  const onClose = vi.fn();

  beforeEach(() => {
    onClose.mockClear();
    vi.clearAllMocks();
  });

  /** 挂载时会异步读取上次的内容，必须等这次 setState 落定再断言。 */
  async function renderWidget() {
    await act(async () => {
      render(<NotepadWidget onClose={onClose} />);
    });
  }

  it("渲染标题", async () => {
    await renderWidget();
    expect(screen.getByText("记事本")).toBeInTheDocument();
  });

  it("显示文本区域", async () => {
    await renderWidget();
    expect(screen.getByPlaceholderText("在此输入笔记...")).toBeInTheDocument();
  });

  it("关闭按钮调用onClose", async () => {
    await renderWidget();
    fireEvent.click(screen.getByLabelText("关闭"));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("初始状态显示已保存", async () => {
    await renderWidget();
    expect(screen.getByText("已保存")).toBeInTheDocument();
  });

  it("输入内容后显示保存按钮", async () => {
    await renderWidget();
    const textarea = screen.getByPlaceholderText("在此输入笔记...");
    fireEvent.change(textarea, { target: { value: "新笔记" } });
    expect(screen.getByText("保存")).toBeInTheDocument();
  });

  it("点击保存调用set_config", async () => {
    vi.mocked(invoke).mockResolvedValue(undefined);
    await renderWidget();
    const textarea = screen.getByPlaceholderText("在此输入笔记...");
    fireEvent.change(textarea, { target: { value: "保存测试" } });
    await act(async () => {
      fireEvent.click(screen.getByText("保存"));
    });
    expect(invoke).toHaveBeenCalledWith("set_config", { key: "notepad_content", value: "保存测试" });
  });

  it("从后端加载已有笔记", async () => {
    vi.mocked(invoke).mockResolvedValue("已有的笔记内容");
    await renderWidget();
    expect(screen.getByPlaceholderText("在此输入笔记...")).toHaveValue("已有的笔记内容");
  });

  it("未保存就关闭时自动持久化", async () => {
    vi.mocked(invoke).mockResolvedValue(undefined);
    const { unmount } = render(<NotepadWidget onClose={onClose} />);
    const textarea = screen.getByPlaceholderText("在此输入笔记...");
    fireEvent.change(textarea, { target: { value: "未保存的笔记" } });
    await act(async () => {
      unmount();
    });
    expect(invoke).toHaveBeenCalledWith("set_config", {
      key: "notepad_content",
      value: "未保存的笔记",
    });
  });

  it("默认编辑模式，可切换到预览渲染 Markdown", async () => {
    vi.mocked(invoke).mockResolvedValue("# 标题\n\n**粗体**");
    await renderWidget();
    expect(screen.getByRole("tab", { name: "编辑" }).getAttribute("aria-selected")).toBe("true");

    fireEvent.click(screen.getByRole("tab", { name: "预览" }));
    const preview = document.querySelector(".notepad-preview");
    expect(preview?.innerHTML).toContain("<h1>标题</h1>");
    expect(preview?.innerHTML).toContain("<strong>粗体</strong>");
    expect(screen.queryByPlaceholderText("在此输入笔记...")).toBeNull();
  });

  it("预览模式阻断 XSS，不渲染 script/onerror", async () => {
    vi.mocked(invoke).mockResolvedValue('<script>alert(1)</script>\n\n<img src=x onerror="alert(2)">');
    await renderWidget();
    fireEvent.click(screen.getByRole("tab", { name: "预览" }));
    const html = document.querySelector(".notepad-preview")?.innerHTML || "";
    expect(html).not.toContain("<script");
    expect(html).not.toContain("onerror");
  });

  it("底栏显示字数统计", async () => {
    vi.mocked(invoke).mockResolvedValue("你好世界 hello world");
    await renderWidget();
    expect(document.querySelector(".notepad-footer")?.textContent).toContain("6 字");
  });

  it("切回编辑模式保留原文", async () => {
    vi.mocked(invoke).mockResolvedValue("# 标题");
    await renderWidget();
    fireEvent.click(screen.getByRole("tab", { name: "预览" }));
    fireEvent.click(screen.getByRole("tab", { name: "编辑" }));
    expect(screen.getByPlaceholderText("在此输入笔记...")).toHaveValue("# 标题");
  });
});
