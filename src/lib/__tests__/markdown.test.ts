import { describe, expect, it } from "vitest";
import { renderMarkdown, countWords } from "../markdown";

describe("markdown 渲染与净化", () => {
  it("渲染标题、粗体与链接", () => {
    const html = renderMarkdown("# 标题\n\n**粗体** 和 [链接](https://example.com)");
    expect(html).toContain("<h1>标题</h1>");
    expect(html).toContain("<strong>粗体</strong>");
    expect(html).toContain('href="https://example.com"');
  });

  it("阻断 script 标签与 onerror 事件属性", () => {
    const html = renderMarkdown('<script>alert(1)</script>\n\n<img src=x onerror="alert(2)">');
    expect(html).not.toContain("<script");
    expect(html).not.toContain("onerror");
    expect(html).not.toContain("alert(");
  });

  it("阻断 javascript: 协议链接", () => {
    const html = renderMarkdown("[点我](javascript:alert(1))");
    expect(html.toLowerCase()).not.toContain("javascript:");
  });

  it("空内容返回空字符串", () => {
    expect(renderMarkdown("")).toBe("");
  });

  it("字数统计：中文按字、英文按词", () => {
    expect(countWords("你好世界")).toBe(4);
    expect(countWords("hello world")).toBe(2);
    expect(countWords("# 标题 **粗体**")).toBe(4); // 标题2 + 粗体2
    expect(countWords("")).toBe(0);
  });
});
