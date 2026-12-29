import { useEffect, useLayoutEffect, useState } from "hono/jsx/dom";
export function useNotice() {
  const [notice, setNotice] = useState("");
  useEffect(() => {
    if (notice) {
      const timer = setTimeout(() => setNotice(""), 2400);
      return () => clearTimeout(timer);
    }
  }, [notice]);
  useLayoutEffect(() => {
    if (!notice) return;
    const toast = document.querySelector<HTMLElement>(
      'div[role="status"][popover]',
    );
    if (toast && typeof toast.showPopover === "function") {
      try {
        if (toast.matches(":popover-open")) toast.hidePopover();
        toast.showPopover();
      } catch {}
    }
  }, [notice]);
  return [notice, setNotice] as const;
}
