import { describe, it, expect, vi, beforeEach } from "vitest";
import { act, render, screen, fireEvent } from "@testing-library/react";
import { invoke } from "@tauri-apps/api/core";
import { useConfigStore } from "../../../stores/configStore";
import SettingsDialog from "../SettingsDialog";

describe("SettingsDialog", () => {
  const onClose = vi.fn();

  beforeEach(() => {
    onClose.mockClear();
    useConfigStore.setState({
      theme: "classic-blue", opacity: 1.0, dockPosition: "right",
      autoHide: true, alwaysOnTop: true, showInTray: true, hideDelay: 500,
    });
  });

  it("显示设置标题", () => {
    render(<SettingsDialog onClose={onClose} />);
    expect(screen.getByText("设置")).toBeInTheDocument();
  });

  it("显示透明度滑块", () => {
    render(<SettingsDialog onClose={onClose} />);
    expect(screen.getByText("窗口透明度")).toBeInTheDocument();
    // 透明度与界面缩放都可能是 100%，这里只要求至少出现一次
    expect(screen.getAllByText("100%").length).toBeGreaterThan(0);
  });

  it("显示停靠位置按钮", () => {
    render(<SettingsDialog onClose={onClose} />);
    expect(screen.getByText("停靠位置")).toBeInTheDocument();
    expect(screen.getByText("左")).toBeInTheDocument();
    expect(screen.getByText("右")).toBeInTheDocument();
    expect(screen.getByText("上")).toBeInTheDocument();
    expect(screen.getByText("下")).toBeInTheDocument();
  });

  it("当前停靠位置高亮", () => {
    render(<SettingsDialog onClose={onClose} />);
    const rightBtn = screen.getByText("右");
    expect(rightBtn).toHaveClass("active");
  });

  it("显示自动隐藏开关", () => {
    render(<SettingsDialog onClose={onClose} />);
    expect(screen.getByText("启用自动隐藏")).toBeInTheDocument();
  });

  it("显示置顶开关", () => {
    render(<SettingsDialog onClose={onClose} />);
    expect(screen.getByText("窗口置顶")).toBeInTheDocument();
  });

  it("关闭按钮调用onClose", () => {
    render(<SettingsDialog onClose={onClose} />);
    fireEvent.click(screen.getByText("✕"));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("点击遮罩层关闭", () => {
    render(<SettingsDialog onClose={onClose} />);
    fireEvent.click(document.querySelector(".settings-overlay")!);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("切换停靠位置", () => {
    render(<SettingsDialog onClose={onClose} />);
    fireEvent.click(screen.getByText("左"));
    expect(useConfigStore.getState().dockPosition).toBe("left");
  });

  it("切换自动隐藏", () => {
    render(<SettingsDialog onClose={onClose} />);
    const checkbox = screen.getByText("启用自动隐藏").closest("label")!.querySelector("input")!;
    fireEvent.click(checkbox);
    expect(useConfigStore.getState().autoHide).toBe(false);
  });

  it("可以切换开机自启", async () => {
    const invokeMock = vi.mocked(invoke);
    invokeMock.mockClear();
    render(<SettingsDialog onClose={onClose} />);
    await act(async () => {
      fireEvent.click(screen.getByLabelText("开机自动启动"));
    });
    expect(invokeMock).toHaveBeenCalledWith("set_autostart", { enabled: true });
    expect(useConfigStore.getState().autostart).toBe(true);
  });

  it("显示开机自启写入失败的原因", () => {
    useConfigStore.setState({ autostartError: "写入开机自启失败 (code 5)" });
    render(<SettingsDialog onClose={onClose} />);
    expect(screen.getByText("写入开机自启失败 (code 5)")).toBeInTheDocument();
  });

  it("未设置密码时可以从设置里开启程序锁", async () => {
    useConfigStore.setState({ lockPassword: "" });
    render(<SettingsDialog onClose={onClose} />);
    await act(async () => {
      fireEvent.click(screen.getByText("设置密码"));
    });
    expect(screen.getByText("设置程序锁密码")).toBeInTheDocument();
  });

  it("已设置密码时显示已开启状态", () => {
    useConfigStore.setState({ lockPassword: "sha256:abc" });
    render(<SettingsDialog onClose={onClose} />);
    expect(screen.getByText("已开启，下次启动需输入密码")).toBeInTheDocument();
    expect(screen.getByText("修改 / 取消")).toBeInTheDocument();
  });

  it("可以关闭托盘图标显示", async () => {
    const invokeMock = vi.mocked(invoke);
    invokeMock.mockClear();
    useConfigStore.setState({ showInTray: true });
    render(<SettingsDialog onClose={onClose} />);
    await act(async () => {
      fireEvent.click(screen.getByLabelText("显示托盘图标"));
    });
    expect(invokeMock).toHaveBeenCalledWith("set_tray_visible", { enabled: false });
    expect(useConfigStore.getState().showInTray).toBe(false);
  });

  it("可以立即备份数据", async () => {
    const invokeMock = vi.mocked(invoke);
    invokeMock.mockReset();
    invokeMock.mockResolvedValue({ name: "gstart-20261210.db" });
    render(<SettingsDialog onClose={onClose} />);
    await act(async () => {
      fireEvent.click(screen.getByText("立即备份"));
    });
    expect(invokeMock).toHaveBeenCalledWith("backup_now");
    expect(screen.getByText(/已备份/)).toBeInTheDocument();
  });
});
