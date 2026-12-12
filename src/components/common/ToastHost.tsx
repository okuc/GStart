import { useEffect, useState } from "react";
import { onToast, type ToastMessage } from "../../lib/toast";
import "./ToastHost.scss";

/** 每条提示的存活时长（毫秒）。错误稍长一点，够看清。 */
const DURATION: Record<ToastMessage["kind"], number> = {
  error: 5000,
  info: 3200,
  success: 2800,
};

/** 同时最多显示几条，超出丢弃最早的那条，避免刷屏盖住界面。 */
const MAX_VISIBLE = 4;

export default function ToastHost() {
  const [items, setItems] = useState<ToastMessage[]>([]);

  useEffect(() => {
    const timers = new Map<number, ReturnType<typeof setTimeout>>();

    /** 重排同一条提示的自动消失计时；粘性提示不排。 */
    const arm = (message: ToastMessage) => {
      const existing = timers.get(message.id);
      if (existing) {
        clearTimeout(existing);
        timers.delete(message.id);
      }
      if (message.sticky || message.dismissed) return;
      timers.set(
        message.id,
        setTimeout(() => {
          setItems((prev) => prev.filter((i) => i.id !== message.id));
          timers.delete(message.id);
        }, DURATION[message.kind]),
      );
    };

    const unsubscribe = onToast((message) => {
      setItems((prev) => {
        if (message.dismissed) {
          return prev.filter((i) => i.id !== message.id);
        }
        // 同 id 视为「更新这条」，不新增
        const index = prev.findIndex((i) => i.id === message.id);
        if (index >= 0) {
          const next = prev.slice();
          next[index] = { ...next[index], ...message };
          return next;
        }
        return [...prev, message].slice(-MAX_VISIBLE);
      });
      arm(message);
    });

    return () => {
      unsubscribe();
      for (const t of timers.values()) {
        clearTimeout(t);
      }
      timers.clear();
    };
  }, []);

  const dismiss = (id: number) => {
    setItems((prev) => prev.filter((i) => i.id !== id));
  };

  if (items.length === 0) return null;

  return (
    <div className="toast-host" role="status" aria-live="polite">
      {items.map((item) => (
        <div
          key={item.id}
          className={`toast-item toast-${item.kind}`}
          onClick={() => dismiss(item.id)}
          title="点击关闭"
        >
          {item.text}
        </div>
      ))}
    </div>
  );
}
