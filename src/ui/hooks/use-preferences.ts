import { useState, useEffect, useLayoutEffect } from "hono/jsx/dom";
export function usePreferences() {
  const [lang, setLang] = useState(localStorage.lang || "zh");
  const [theme, setTheme] = useState(localStorage.theme || "violet");
  const [mode, setMode] = useState(localStorage.mode || "system");
  const [systemDark, setSystemDark] = useState(
    matchMedia("(prefers-color-scheme: dark)").matches,
  );
  const dark = mode === "system" ? systemDark : mode === "dark";
  useEffect(() => {
    const media = matchMedia("(prefers-color-scheme: dark)");
    const update = () => setSystemDark(media.matches);
    update();
    media.addEventListener("change", update);
    return () => media.removeEventListener("change", update);
  }, []);
  function t(zh: string, en: string) {
    return lang === "zh" ? zh : en;
  }
  const [collapsed, setCollapsed] = useState(
    localStorage.sidebar === "collapsed",
  );
  useLayoutEffect(() => {
    const root = document.documentElement;
    document.title = "Veil";
    root.lang = t("zh-CN", "en");
    root.classList.toggle("dark", dark);
    root.dataset.theme = theme;
    localStorage.lang = lang;
    localStorage.mode = mode;
    localStorage.theme = theme;
    localStorage.sidebar = collapsed ? "collapsed" : "";
  }, [lang, theme, dark, mode, collapsed]);

  return {
    lang,
    setLang,
    theme,
    setTheme,
    mode,
    setMode,
    dark,
    collapsed,
    setCollapsed,
    t,
  };
}
