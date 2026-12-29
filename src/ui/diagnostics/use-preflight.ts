import { useEffect, useState } from "hono/jsx/dom";
import type { PreflightReport } from "@/diagnostics/preflight";
export function usePreflight() {
  const [preflight, setPreflight] = useState<PreflightReport | null>(null);
  const [preflightOpen, setPreflightOpen] = useState(false);
  const [preflightChecking, setPreflightChecking] = useState(false);
  async function runEnvPreflight(autoPopup = false) {
    setPreflightChecking(true);
    try {
      const res = await fetch("/preflight");
      if (!res.ok) return;
      const next = (await res.json()) as PreflightReport;
      setPreflight(next);
      if (autoPopup && next.failedCount > 0) setPreflightOpen(true);
    } catch {
    } finally {
      setPreflightChecking(false);
    }
  }
  useEffect(() => {
    void runEnvPreflight(true);
  }, []);
  return {
    preflight,
    preflightOpen,
    setPreflightOpen,
    preflightChecking,
    runEnvPreflight,
  };
}
