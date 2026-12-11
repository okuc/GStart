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
});
