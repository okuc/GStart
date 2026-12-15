import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { invoke } from "@tauri-apps/api/core";
import CalendarWidget from "../CalendarWidget";

describe("CalendarWidget", () => {
  const onClose = vi.fn();

  beforeEach(() => {
    onClose.mockClear();
    vi.mocked(invoke).mockReset();
    vi.mocked(invoke).mockResolvedValue(null);
  });

  it("渲染日历标题", () => {
    render(<CalendarWidget onClose={onClose} />);
    const now = new Date();
    const year = now.getFullYear();
    const title = document.querySelector(".calendar-title");
    expect(title?.textContent).toContain(year.toString());
  });

  it("显示星期标题", () => {
    render(<CalendarWidget onClose={onClose} />);
    for (const day of ["日", "一", "二", "三", "四", "五", "六"]) {
      expect(screen.getByText(day)).toBeInTheDocument();
    }
  });

  it("关闭按钮调用onClose", () => {
    render(<CalendarWidget onClose={onClose} />);
    fireEvent.click(screen.getByLabelText("关闭"));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("点击遮罩层关闭", () => {
    render(<CalendarWidget onClose={onClose} />);
    const overlay = document.querySelector(".calendar-overlay");
    fireEvent.click(overlay!);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("点击内容区不关闭", () => {
    render(<CalendarWidget onClose={onClose} />);
    const widget = document.querySelector(".calendar-widget");
    fireEvent.click(widget!);
    expect(onClose).not.toHaveBeenCalled();
  });

  it("切换月份按钮存在", () => {
    render(<CalendarWidget onClose={onClose} />);
    expect(screen.getByText("<")).toBeInTheDocument();
    expect(screen.getByText(">")).toBeInTheDocument();
  });

  it("点击前进按钮切换月份", () => {
    render(<CalendarWidget onClose={onClose} />);
    const now = new Date();
    fireEvent.click(screen.getByText(">"));
    const nextMonth = new Date(now.getFullYear(), now.getMonth() + 1, 1);
    const monthNames = ["一月", "二月", "三月", "四月", "五月", "六月", "七月", "八月", "九月", "十月", "十一月", "十二月"];
    const title = document.querySelector(".calendar-title");
    expect(title?.textContent).toContain(monthNames[nextMonth.getMonth()]);
  });

  it("今天日期高亮", () => {
    render(<CalendarWidget onClose={onClose} />);
    const today = new Date().getDate().toString();
    const todayEl = document.querySelector(".calendar-day.today");
    expect(todayEl).toBeTruthy();
    expect(todayEl?.querySelector(".calendar-day-num")?.textContent).toBe(today);
  });

  it("每个日期格子显示农历或节气标签", () => {
    render(<CalendarWidget onClose={onClose} />);
    const badges = document.querySelectorAll(".calendar-day-badge");
    expect(badges.length).toBeGreaterThan(27);
    expect(Array.from(badges).every((b) => !!b.textContent?.trim())).toBe(true);
  });

  it("日历格子补全为整周（7 的倍数）", () => {
    render(<CalendarWidget onClose={onClose} />);
    const cells = document.querySelectorAll(".calendar-day");
    expect(cells.length % 7).toBe(0);
  });

  it("点击日期显示当日详情（农历与干支）", () => {
    render(<CalendarWidget onClose={onClose} />);
    const cells = document.querySelectorAll(".calendar-day");
    fireEvent.click(cells[7]); // 第二周第一个格子，必在当月内或其边界
    const meta = document.querySelector(".detail-meta");
    expect(meta?.textContent).toContain("农历");
    expect(meta?.textContent).toContain("月");
  });

  it("节假日/调休/周末着色由 getDayInfo 驱动（着色映射已在 lib 测试覆盖）", () => {
    render(<CalendarWidget onClose={onClose} />);
    // 当前日期（2026-12-14 周一）应为工作日，无 rest/holiday/makeup 类
    const todayCell = document.querySelector(".calendar-day.today");
    expect(todayCell).toBeTruthy();
    expect(todayCell?.className).not.toContain("holiday");
    // 整月格子中至少有周末休息日着色
    const restCells = document.querySelectorAll(".calendar-day.rest");
    expect(restCells.length).toBeGreaterThan(0);
  });

  it("计划任务在对应日期显示圆点并在详情列出", async () => {
    const now = new Date();
    const mmdd = `${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
    vi.mocked(invoke).mockImplementation(async (cmd: string) => {
      if (cmd === "get_tasks") {
        return [
          { id: "t1", name: "晨间计划", taskType: "reminder", triggerType: "date", triggerConfig: mmdd, enabled: true },
        ];
      }
      return null;
    });
    render(<CalendarWidget onClose={onClose} />);
    const cells = document.querySelectorAll(".calendar-day");
    const target = document.querySelector(".calendar-day.today");
    await waitFor(() => {
      expect(target?.querySelector(".calendar-task-dot")).toBeTruthy();
    });
    fireEvent.click(target!);
    expect(document.querySelector(".detail-tasks")?.textContent).toContain("晨间计划");
    expect(cells.length).toBeGreaterThan(0);
  });
});
