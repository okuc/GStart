/** Markdown → 安全 HTML。
 *  用 marked 解析、DOMPurify 净化，阻断 <script>/onerror/javascript: 等 XSS 载体。
 *  在无 DOM 的环境（SSR/Node）降级为转义后的纯文本，绝不输出未净化 HTML。
 */
import { marked } from "marked";
import DOMPurify from "dompurify";

marked.setOptions({ gfm: true, breaks: true });

const escapeHtml = (s: string) =>
  s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
   .replace(/"/g, "&quot;").replace(/'/g, "&#39;");

interface Purifier {
  sanitize(html: string, config?: Record<string, unknown>): string;
}

function getPurifier(): Purifier | null {
  const p = DOMPurify as unknown as Purifier;
  return typeof p?.sanitize === "function" ? p : null;
}

/** 返回可直接 dangerouslySetInnerHTML 的安全 HTML。 */
export function renderMarkdown(md: string): string {
  const raw = marked.parse(md || "", { async: false }) as string;
  const purifier = getPurifier();
  if (!purifier) {
    // 无 DOM 环境：仅保留换行与转义，不输出标签
    return escapeHtml(md || "").replace(/\n/g, "<br>");
  }
  return purifier.sanitize(raw, {
    ADD_ATTR: ["target", "rel"],
    FORBID_TAGS: ["style", "form", "input", "iframe", "object", "embed"],
    FORBID_ATTR: ["style"],
  });
}

/** 纯文本字数（去掉 Markdown 标记后的近似值，用于状态栏）。 */
export function countWords(md: string): number {
  if (!md) return 0;
  const plain = md
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/[#*_>`~\-[\]()]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  // 中文按字计，英文按词计
  const cjk = (plain.match(/[\u4e00-\u9fff]/g) || []).length;
  const words = (plain.replace(/[\u4e00-\u9fff]/g, " ").match(/[A-Za-z0-9]+/g) || []).length;
  return cjk + words;
}
