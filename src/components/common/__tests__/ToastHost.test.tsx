import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { render, screen, act, cleanup } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import ToastHost from "../ToastHost";
import { toast, __resetToastBus } from "../../../lib/toast";

describe("ToastHost", () => {
  beforeEach(() => {
    __resetToastBus();
    vi.useFakeTimers();
  });

  afterEach(() => {
    cleanup();
    vi.useRealTimers();
  });

  it("没有消息时不渲染容器", () => {
    const { container } = render(<ToastHost />);
    expect(container.firstChild).toBeNull();
  });

  it("推送后显示文本", () => {
    render(<ToastHost />);
    act(() => {
      toast("导入失败：文件格式错误");
    });
    expect(screen.getByText("导入失败：文件格式错误")).toBeInTheDocument();
  });

  it("点击可立即关闭", async () => {
    // 点击后同步移除，不需要等定时器；这里换回真实定时器以便 userEvent 正常推进
    vi.useRealTimers();
    render(<ToastHost />);
    act(() => {
      toast("点我关掉", "info");
    });
    await userEvent.click(screen.getByText("点我关掉"));
    expect(screen.queryByText("点我关掉")).not.toBeInTheDocument();
  });

  it("到时自动消失", () => {
    render(<ToastHost />);
    act(() => {
      toast("会自己消失", "success");
    });
    expect(screen.getByText("会自己消失")).toBeInTheDocument();

    // success 的存活时长是 2800ms，推进 3000ms 应已移除
    act(() => {
      vi.advanceTimersByTime(3000);
    });
    expect(screen.queryByText("会自己消失")).not.toBeInTheDocument();
  });

  it("超过 4 条时挤掉最早的一条，避免刷屏", () => {
    render(<ToastHost />);
    act(() => {
      for (let i = 1; i <= 5; i++) toast(`第 ${i} 条`);
    });
    expect(screen.queryByText("第 1 条")).not.toBeInTheDocument();
    expect(screen.getByText("第 5 条")).toBeInTheDocument();
    expect(screen.getAllByRole("status")[0].children).toHaveLength(4);
  });

  it("错误类型的提示优先展示更久（5000ms）", () => {
    render(<ToastHost />);
    act(() => {
      toast("错误提示", "error");
    });
    act(() => {
      vi.advanceTimersByTime(4000);
    });
    // 4 秒时仍在（info 是 3200ms 就没了）
    expect(screen.getByText("错误提示")).toBeInTheDocument();
    act(() => {
      vi.advanceTimersByTime(1200);
    });
    expect(screen.queryByText("错误提示")).not.toBeInTheDocument();
  });
});
