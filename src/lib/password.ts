/** 密码工具：统一 SHA-256 存储格式，兼容早期版本的明文密码。 */

export async function sha256(text: string): Promise<string> {
  const data = new TextEncoder().encode(text);
  const digest = await crypto.subtle.digest("SHA-256", data);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

export async function hashPassword(text: string): Promise<string> {
  return `sha256:${await sha256(text)}`;
}

export async function verifyPassword(input: string, stored: string): Promise<boolean> {
  if (!stored) return false;
  if (!stored.startsWith("sha256:")) return input === stored;
  return `sha256:${await sha256(input)}` === stored;
}
