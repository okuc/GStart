import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import CalendarWidget from "../CalendarWidget";

describe("CalendarWidget", () => {
  const onClose = vi.fn();

  beforeEach(() => {
    onClose.mockClear();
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
    expect(todayEl?.textContent).toBe(today);
  });
});
