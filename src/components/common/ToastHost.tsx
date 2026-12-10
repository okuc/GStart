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

    const unsubscribe = onToast((message) => {
      setItems((prev) => {
        const next = [...prev, message];
        // 超量时把最早的挤出去，并清掉它的定时器
        while (next.length > MAX_VISIBLE) {
          const dropped = next.shift();
          if (dropped) {
            const t = timers.get(dropped.id);
            if (t) {
              clearTimeout(t);
              timers.delete(dropped.id);
            }
          }
        }
        return next;
      });

      timers.set(
        message.id,
        setTimeout(() => {
          setItems((prev) => prev.filter((i) => i.id !== message.id));
          timers.delete(message.id);
        }, DURATION[message.kind]),
      );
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
