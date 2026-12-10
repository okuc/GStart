import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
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
