import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import CollectorWidget from "../CollectorWidget";

describe("CollectorWidget", () => {
  const onClose = vi.fn();

  beforeEach(() => {
    onClose.mockClear();
    localStorage.clear();
  });

  it("渲染标题", () => {
    render(<CollectorWidget onClose={onClose} />);
    expect(screen.getByText("收集面板")).toBeInTheDocument();
  });

  it("空状态提示", () => {
    render(<CollectorWidget onClose={onClose} />);
    expect(screen.getByText("暂无收集内容")).toBeInTheDocument();
  });

  it("输入并添加内容", () => {
    render(<CollectorWidget onClose={onClose} />);
    const input = screen.getByPlaceholderText("输入内容后回车添加...");
    fireEvent.change(input, { target: { value: "测试文本" } });
    fireEvent.keyDown(input, { key: "Enter" });
    expect(screen.getByText("测试文本")).toBeInTheDocument();
    expect(screen.queryByText("暂无收集内容")).not.toBeInTheDocument();
  });

  it("点击添加按钮添加内容", () => {
    render(<CollectorWidget onClose={onClose} />);
    const input = screen.getByPlaceholderText("输入内容后回车添加...");
    fireEvent.change(input, { target: { value: "按钮添加" } });
    const addBtn = screen.getByText("添加");
    fireEvent.click(addBtn);
    expect(screen.getByText("按钮添加")).toBeInTheDocument();
  });

  it("空输入不添加", () => {
    render(<CollectorWidget onClose={onClose} />);
    const input = screen.getByPlaceholderText("输入内容后回车添加...");
    fireEvent.keyDown(input, { key: "Enter" });
    expect(screen.getByText("暂无收集内容")).toBeInTheDocument();
  });

  it("关闭按钮调用onClose", () => {
    render(<CollectorWidget onClose={onClose} />);
    fireEvent.click(screen.getByLabelText("关闭"));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("数据持久化到localStorage", () => {
    render(<CollectorWidget onClose={onClose} />);
    const input = screen.getByPlaceholderText("输入内容后回车添加...");
    fireEvent.change(input, { target: { value: "持久化测试" } });
    fireEvent.keyDown(input, { key: "Enter" });
    const saved = JSON.parse(localStorage.getItem("collector_items") || "[]");
    expect(saved.map((x: { text: string }) => x.text)).toContain("持久化测试");
  });

  it("加载已保存的数据", () => {
    localStorage.setItem("collector_items", JSON.stringify(["已保存项1", "已保存项2"]));
    render(<CollectorWidget onClose={onClose} />);
    expect(screen.getByText("已保存项1")).toBeInTheDocument();
    expect(screen.getByText("已保存项2")).toBeInTheDocument();
  });

  it("删除项目", () => {
    localStorage.setItem("collector_items", JSON.stringify(["要删除的"]));
    render(<CollectorWidget onClose={onClose} />);
    const deleteBtn = screen.getByTitle("删除");
    fireEvent.click(deleteBtn);
    expect(screen.queryByText("要删除的")).not.toBeInTheDocument();
  });

  it("搜索过滤收集内容", () => {
    localStorage.setItem("collector_items", JSON.stringify(["苹果手机", "香蕉水果", "苹果电脑"]));
    render(<CollectorWidget onClose={onClose} />);
    const search = screen.getByPlaceholderText("搜索已收集内容...");
    fireEvent.change(search, { target: { value: "苹果" } });
    expect(screen.getByText("苹果手机")).toBeInTheDocument();
    expect(screen.getByText("苹果电脑")).toBeInTheDocument();
    expect(screen.queryByText("香蕉水果")).not.toBeInTheDocument();
  });

  it("条目显示相对时间", () => {
    localStorage.setItem("collector_items", JSON.stringify([
      { id: "a", text: "带时间戳的条目", createdAt: Date.now() },
    ]));
    render(<CollectorWidget onClose={onClose} />);
    expect(screen.getByText("刚刚")).toBeInTheDocument();
  });

  it("无匹配结果时显示提示", () => {
    localStorage.setItem("collector_items", JSON.stringify(["存在的内容"]));
    render(<CollectorWidget onClose={onClose} />);
    fireEvent.change(screen.getByPlaceholderText("搜索已收集内容..."), { target: { value: "不存在" } });
    expect(screen.getByText("没有匹配的内容")).toBeInTheDocument();
  });
});
