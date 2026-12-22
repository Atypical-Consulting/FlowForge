import { AnimatePresence } from "motion/react";
import { useEffect, useRef } from "react";
import { useToastStore } from "@/framework/stores/toast";
import { Toast } from "./Toast";

export function ToastContainer() {
  const { toasts, removeToast } = useToastStore();
  const timeoutRefs = useRef<Map<string, ReturnType<typeof setTimeout>>>(
    new Map(),
  );

  const visibleToasts = toasts.slice(-3);

  useEffect(() => {
    for (const toast of visibleToasts) {
      if (!toast.duration || timeoutRefs.current.has(toast.id)) {
        continue;
      }

      const timeoutId = setTimeout(() => {
        removeToast(toast.id);
        timeoutRefs.current.delete(toast.id);
      }, toast.duration);

      timeoutRefs.current.set(toast.id, timeoutId);
    }

    return () => {
      const visibleIds = new Set(visibleToasts.map((t) => t.id));
      for (const [id, timeoutId] of timeoutRefs.current.entries()) {
        if (!visibleIds.has(id)) {
          clearTimeout(timeoutId);
          timeoutRefs.current.delete(id);
        }
      }
    };
  }, [visibleToasts, removeToast]);

  useEffect(() => {
    return () => {
      for (const timeoutId of timeoutRefs.current.values()) {
        clearTimeout(timeoutId);
      }
      timeoutRefs.current.clear();
    };
  }, []);

  const handleDismiss = (id: string) => {
    const timeoutId = timeoutRefs.current.get(id);
    if (timeoutId) {
      clearTimeout(timeoutId);
      timeoutRefs.current.delete(id);
    }
    removeToast(id);
  };

  return (
    <div
      role="status"
      // Above the action bar of a blade; at the top while a dialog is open.
      className="fixed bottom-20 right-4 z-50 flex flex-col-reverse gap-2 in-[body:has([aria-modal=true])]:top-4 in-[body:has([aria-modal=true])]:bottom-auto"
    >
      <AnimatePresence mode="popLayout">
        {visibleToasts.map((toast) => (
          <Toast
            key={toast.id}
            toast={toast}
            onDismiss={() => handleDismiss(toast.id)}
          />
        ))}
      </AnimatePresence>
    </div>
  );
}
