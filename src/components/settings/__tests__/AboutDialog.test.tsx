import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import AboutDialog from "../AboutDialog";
import { invoke } from "@tauri-apps/api/core";

describe("AboutDialog", () => {
  const onClose = vi.fn();

  beforeEach(() => {
    onClose.mockClear();
    vi.mocked(invoke).mockResolvedValue(null);
  });

  it("显示应用名称", () => {
    render(<AboutDialog onClose={onClose} />);
    expect(screen.getByText("极速启动")).toBeInTheDocument();
  });

  it("显示副标题", () => {
    render(<AboutDialog onClose={onClose} />);
    const subtitle = document.querySelector(".about-subtitle");
    expect(subtitle?.textContent).toContain("GStart");
  });

  it("显示版本号", () => {
    render(<AboutDialog onClose={onClose} />);
    // 只校验格式，避免每次升版本都要改测试
    expect(screen.getByText(/^版本 \d+\.\d+\.\d+$/)).toBeInTheDocument();
  });

  it("显示功能列表", () => {
    render(<AboutDialog onClose={onClose} />);
    expect(screen.getByText(/快捷方式管理/)).toBeInTheDocument();
    expect(screen.getByText(/分组管理/)).toBeInTheDocument();
    expect(screen.getByText(/皮肤系统/)).toBeInTheDocument();
    expect(screen.getByText(/全局热键/)).toBeInTheDocument();
  });

  it("关闭按钮调用onClose", () => {
    render(<AboutDialog onClose={onClose} />);
    fireEvent.click(screen.getByLabelText("关闭"));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("点击遮罩层关闭", () => {
    render(<AboutDialog onClose={onClose} />);
    fireEvent.click(document.querySelector(".about-overlay")!);
    expect(onClose).toHaveBeenCalled();
  });

  it("有更新时提示新版本号", async () => {
    vi.mocked(invoke).mockImplementation(async (cmd: string) => {
      if (cmd === "app_version") return "1.3.0";
      if (cmd === "get_config") return null;
      if (cmd === "check_update") {
        return {
          currentVersion: "1.3.0",
          latestVersion: "1.3.0",
          hasUpdate: true,
          notes: "修复若干问题",
          url: "https://example.com/a.exe",
          mandatory: false,
        };
      }
      return null;
    });

    render(<AboutDialog onClose={onClose} />);
    fireEvent.click(screen.getByText("检查更新"));

    await waitFor(() => {
      expect(screen.getByText(/发现新版本 1.3.0/)).toBeInTheDocument();
    });
    expect(screen.getByText("修复若干问题")).toBeInTheDocument();
  });

  it("无更新时提示已是最新", async () => {
    vi.mocked(invoke).mockImplementation(async (cmd: string) => {
      if (cmd === "app_version") return "1.3.0";
      if (cmd === "check_update") {
        return { currentVersion: "1.3.0", latestVersion: "1.2.0", hasUpdate: false, mandatory: false };
      }
      return null;
    });

    render(<AboutDialog onClose={onClose} />);
    fireEvent.click(screen.getByText("检查更新"));

    await waitFor(() => {
      expect(screen.getByText(/已是最新版本/)).toBeInTheDocument();
    });
  });

  it("检查失败时展示错误", async () => {
    vi.mocked(invoke).mockImplementation(async (cmd: string) => {
      if (cmd === "app_version") return "1.3.0";
      if (cmd === "check_update") throw new Error("网络不可用");
      return null;
    });

    render(<AboutDialog onClose={onClose} />);
    fireEvent.click(screen.getByText("检查更新"));

    await waitFor(() => {
      expect(screen.getByText(/网络不可用/)).toBeInTheDocument();
    });
  });
});
