import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { invoke } from "@tauri-apps/api/core";
import ShortcutEditDialog from "../ShortcutEditDialog";
import { Shortcut } from "../../../stores/shortcutStore";

const urlShortcut: Shortcut = {
  id: "sc-url",
  name: "微博",
  target: "https://weibo.com",
  shortcutType: "url",
  groupId: "grp-1",
  runType: "normal",
  sortOrder: 0,
  useCount: 0,
  createdAt: 1000,
  loginMode: "none",
};

describe("ShortcutEditDialog 快速登录", () => {
  const onSave = vi.fn();
  const onClose = vi.fn();

  beforeEach(() => {
    onSave.mockClear();
    onClose.mockClear();
    vi.mocked(invoke).mockReset();
    vi.mocked(invoke).mockResolvedValue(null);
  });

  it("网址类型显示快速登录选项", () => {
    render(<ShortcutEditDialog shortcut={urlShortcut} onSave={onSave} onClose={onClose} />);
    expect(screen.getByText("快速登录")).toBeInTheDocument();
    expect(screen.getByText("仅打开网址")).toBeInTheDocument();
    expect(screen.getByText("自动填充账号密码")).toBeInTheDocument();
    expect(screen.getByText("自动填充并提交")).toBeInTheDocument();
  });

  it("非网址类型不显示快速登录", () => {
    const appShortcut: Shortcut = { ...urlShortcut, shortcutType: "application", mode: undefined } as Shortcut;
    render(<ShortcutEditDialog shortcut={appShortcut} onSave={onSave} onClose={onClose} />);
    expect(screen.queryByText("快速登录")).not.toBeInTheDocument();
  });

  it("选择仅打开时不提交账号密码", () => {
    render(<ShortcutEditDialog shortcut={urlShortcut} onSave={onSave} onClose={onClose} />);
    fireEvent.click(screen.getByText("保存"));
    const payload = onSave.mock.calls[0][0];
    expect(payload.loginMode).toBe("none");
    expect(payload.loginUser).toBeUndefined();
    expect(payload.loginPassword).toBe("");
  });

  it("选择自动填充时会带出账号密码", () => {
    render(<ShortcutEditDialog shortcut={urlShortcut} onSave={onSave} onClose={onClose} />);
    fireEvent.change(screen.getByText("仅打开网址").closest("select")!, { target: { value: "auto" } });
    fireEvent.change(screen.getByPlaceholderText("账号 / 邮箱"), { target: { value: "me@a.com" } });
    fireEvent.change(screen.getByPlaceholderText("密码"), { target: { value: "secret" } });
    fireEvent.click(screen.getByText("保存"));

    const payload = onSave.mock.calls[0][0];
    expect(payload.loginMode).toBe("auto");
    expect(payload.loginUser).toBe("me@a.com");
    expect(payload.loginPassword).toBe("secret");
  });

  it("留空密码表示不改动已保存的密码", () => {
    const withPassword: Shortcut = { ...urlShortcut, loginMode: "fill", loginUser: "me@a.com", hasPassword: true };
    render(<ShortcutEditDialog shortcut={withPassword} onSave={onSave} onClose={onClose} />);
    expect(screen.getByPlaceholderText("已保存密码（留空不修改）")).toBeInTheDocument();
    fireEvent.click(screen.getByText("保存"));
    expect(onSave.mock.calls[0][0].loginPassword).toBeUndefined();
  });

  it("勾选清除密码时提交空字符串", () => {
    const withPassword: Shortcut = { ...urlShortcut, loginMode: "fill", hasPassword: true };
    render(<ShortcutEditDialog shortcut={withPassword} onSave={onSave} onClose={onClose} />);
    fireEvent.click(screen.getByLabelText("清除已保存的密码"));
    fireEvent.click(screen.getByText("保存"));
    expect(onSave.mock.calls[0][0].loginPassword).toBe("");
  });
});

describe("ShortcutEditDialog 路径类型", () => {
  const onSave = vi.fn();
  const onClose = vi.fn();

  beforeEach(() => {
    vi.mocked(invoke).mockReset();
    vi.mocked(invoke).mockResolvedValue(null);
  });

  it("相对路径显示实际路径，并可改为绝对路径", async () => {
    const rel = { ...urlShortcut, target: "./soft/x.exe", shortcutType: "application" } as Shortcut;
    vi.mocked(invoke).mockImplementation(async (cmd) =>
      cmd === "resolve_target_path" ? "D:\\VStart\\soft\\x.exe" : null
    );

    render(<ShortcutEditDialog shortcut={rel} onSave={onSave} onClose={onClose} />);
    expect(screen.getByText("相对路径")).toBeInTheDocument();
    expect(await screen.findByText(/实际路径：D:\\VStart\\soft\\x.exe/)).toBeInTheDocument();

    fireEvent.click(screen.getByText("改为绝对路径"));
    await waitFor(() => {
      expect(screen.getByDisplayValue("D:\\VStart\\soft\\x.exe")).toBeInTheDocument();
    });
  });

  it("绝对路径显示类型，并可转为相对路径", async () => {
    const abs = { ...urlShortcut, target: "D:\\VStart\\soft\\x.exe", shortcutType: "application" } as Shortcut;
    vi.mocked(invoke).mockImplementation(async (cmd) =>
      cmd === "to_relative_path" ? "./soft/x.exe" : null
    );

    render(<ShortcutEditDialog shortcut={abs} onSave={onSave} onClose={onClose} />);
    expect(screen.getByText("绝对路径")).toBeInTheDocument();
    const convertBtn = await screen.findByText("转为相对路径");
    await waitFor(() => expect(convertBtn).not.toBeDisabled());

    fireEvent.click(convertBtn);
    await waitFor(() => {
      expect(screen.getByDisplayValue("./soft/x.exe")).toBeInTheDocument();
    });
  });

  it("网址显示网址类型且不提供路径转换", () => {
    render(<ShortcutEditDialog shortcut={urlShortcut} onSave={onSave} onClose={onClose} />);
    expect(screen.getAllByText("网址").length).toBeGreaterThan(0);
    expect(screen.queryByText("转为相对路径")).not.toBeInTheDocument();
    expect(screen.queryByText("改为绝对路径")).not.toBeInTheDocument();
  });
});


describe("ShortcutEditDialog 新建模式", () => {
  const onSave = vi.fn();
  const onClose = vi.fn();

  beforeEach(() => {
    onSave.mockClear();
    vi.mocked(invoke).mockReset();
    vi.mocked(invoke).mockResolvedValue(null);
  });

  it("新建模式显示添加文案，编辑模式保持原文案", () => {
    const { unmount } = render(
      <ShortcutEditDialog shortcut={urlShortcut} mode="create" onSave={onSave} onClose={onClose} />
    );
    expect(screen.getByText("添加快捷方式")).toBeInTheDocument();
    expect(screen.getByText("添加")).toBeInTheDocument();
    expect(screen.queryByText("编辑快捷方式")).not.toBeInTheDocument();
    unmount();

    render(<ShortcutEditDialog shortcut={urlShortcut} onSave={onSave} onClose={onClose} />);
    expect(screen.getByText("编辑快捷方式")).toBeInTheDocument();
    expect(screen.getByText("保存")).toBeInTheDocument();
  });

  it("连点多次保存只提交一次（防重入锁）", () => {
    const slowSave = vi.fn(async () => { await Promise.resolve(); });
    render(
      <ShortcutEditDialog shortcut={urlShortcut} mode="create" onSave={slowSave} onClose={onClose} />
    );
    const addBtn = screen.getByText("添加");
    for (let i = 0; i < 8; i++) fireEvent.click(addBtn);
    expect(slowSave).toHaveBeenCalledTimes(1);
  });

  it("提交中禁用保存按钮并显示处理中，完成后恢复", async () => {
    let release!: () => void;
    const slowSave = vi.fn(() => new Promise<void>((resolve) => { release = resolve; }));
    render(
      <ShortcutEditDialog shortcut={urlShortcut} mode="create" onSave={slowSave} onClose={onClose} />
    );
    fireEvent.click(screen.getByText("添加"));
    const busyBtn = screen.getByText("处理中...") as HTMLButtonElement;
    expect(busyBtn.disabled).toBe(true);
    expect(screen.getByText("取消")).toBeDisabled();

    release();
    await waitFor(() => expect(screen.getByText("添加")).toBeInTheDocument());
    expect(screen.getByText("添加")).not.toBeDisabled();
  });

  it("新建模式下网址类型不显示目标浏览按钮，文件类型显示", () => {
    const { container } = render(
      <ShortcutEditDialog shortcut={urlShortcut} mode="create" onSave={onSave} onClose={onClose} />
    );
    const targetGroup = () => Array.from(container.querySelectorAll(".edit-group")).find(
      (g) => g.querySelector("label")?.textContent === "目标"
    );
    expect(targetGroup()?.querySelector(".browse-btn")).toBeNull();
    fireEvent.change(screen.getAllByRole("combobox")[0], { target: { value: "application" } });
    expect(targetGroup()?.querySelector(".browse-btn")).not.toBeNull();
  });
});
