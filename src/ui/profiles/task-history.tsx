/** @jsxImportSource hono/jsx/dom */
import type { Translate } from "../types";
import { icon } from "../components/icon";
import { ListChecks } from "lucide";
import type { Snapshot } from "@/shared/contracts";
type Props = {
  t: Translate;
  tasks: Snapshot["tasks"];
  onCancel: (id: string) => void;
};
export function TaskHistory({ t, tasks, onCancel }: Props) {
  if (!tasks.length) return null;
  return (
    <section>
      <h2>
        {icon(ListChecks, 18)}
        {t("任务队列记录", "Task queue history")}
        <span class="sectionTag">{tasks.length}</span>
      </h2>
      <div class="taskList">
        {tasks.slice(0, 8).map((tk) => (
          <div key={tk.taskId} class="taskRow">
            <span class={"taskDot " + tk.status} />
            <strong>{tk.scriptName || tk.op}</strong>
            <span class="pkgTag">
              {tk.source === "remote"
                ? t("远程", "Remote")
                : t("本地", "Local")}
            </span>
            <span>
              {tk.status === "queued"
                ? t("排队中", "Queued")
                : tk.status === "running"
                  ? t("执行中", "Running")
                  : tk.status === "warning"
                    ? t("有警告", "Warning")
                    : tk.status === "succeeded"
                      ? t("已成功", "Succeeded")
                      : tk.status === "cancelled"
                        ? t("已取消", "Cancelled")
                        : t("已失败", "Failed")}
            </span>
            {tk.durationMs !== undefined && <small>{tk.durationMs} ms</small>}
            {tk.status === "queued" && (
              <button
                type="button"
                class="btn danger"
                data-variant="ghost"
                onClick={() => onCancel(tk.taskId)}
              >
                {t("取消排队", "Cancel")}
              </button>
            )}
          </div>
        ))}
      </div>
    </section>
  );
}
