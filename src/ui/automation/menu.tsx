/** @jsxImportSource hono/jsx/dom */
import type { Translate } from "../types";
import { icon } from "../components/icon";
import { useState, useEffect } from "hono/jsx/dom";
import { ListChecks } from "lucide";
import type { Snapshot } from "@/shared/contracts";
import { scriptTitle } from "../settings/scripts";
type Props = {
  t: Translate;
  scripts: Snapshot["scripts"];
  disabled: boolean;
  onSelect: (id: string) => void;
  onAdd: () => void;
};
export function AutomationMenu({
  t,
  scripts,
  disabled,
  onSelect,
  onAdd,
}: Props) {
  const [automationMenuOpen, setAutomationMenuOpen] = useState(false);
  useEffect(() => {
    if (!automationMenuOpen) return;
    const onPointerDown = (e: Event) => {
      if (!(e.target as Element | null)?.closest(".automationMenu"))
        setAutomationMenuOpen(false);
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setAutomationMenuOpen(false);
    };
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [automationMenuOpen]);
  return (
    <div class="automationMenu">
      <button
        type="button"
        class="btn"
        data-variant="outline"
        aria-haspopup="menu"
        aria-expanded={automationMenuOpen ? "true" : "false"}
        disabled={disabled}
        onClick={() => setAutomationMenuOpen(!automationMenuOpen)}
      >
        {icon(ListChecks)}
        {t("自动化", "Automation")}
      </button>
      {automationMenuOpen && (
        <div class="automationDropdown" role="menu">
          {scripts.length ? (
            scripts.map((s) => (
              <button
                key={s.id}
                type="button"
                role="menuitem"
                class="automationOption"
                onClick={() => {
                  setAutomationMenuOpen(false);
                  onSelect(s.id);
                }}
              >
                {scriptTitle(s, t)}
              </button>
            ))
          ) : (
            <button
              type="button"
              role="menuitem"
              class="automationOption automationOptionEmpty"
              onClick={() => {
                setAutomationMenuOpen(false);
                onAdd();
              }}
            >
              {t("暂无脚本 · 去添加", "No scripts · Add")}
            </button>
          )}
        </div>
      )}
    </div>
  );
}
