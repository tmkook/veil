import { useLayoutEffect, useRef } from "hono/jsx/dom";
type MenuActions = {
  openSettings: () => void;
  newProfile: () => void;
  closeAll: () => void;
};
export function useDesktopMenu(actions: MenuActions) {
  const menuActions = useRef(actions);
  menuActions.current = actions;
  useLayoutEffect(() => {
    const onMenu = (e: Event) => {
      const action = (e as CustomEvent<string>).detail;
      if (action === "open-settings") menuActions.current.openSettings();
      else if (action === "new-profile") menuActions.current.newProfile();
      else if (action === "close-all") menuActions.current.closeAll();
    };
    window.addEventListener("veil:menu", onMenu);
    return () => window.removeEventListener("veil:menu", onMenu);
  }, []);
}
