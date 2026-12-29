/** @jsxImportSource hono/jsx/dom */
import type { Fields } from "../types";
import { PanelsTopLeft } from "lucide";
import { icon } from "../components/icon";
import { textInput } from "../components/text-input";
export function LaunchSettings({ form, patch, t }: Fields) {
  return (
    <section class="launchFields">
      <h2>
        {icon(PanelsTopLeft, 18)}
        <label for="startUrls">{t("启动网址", "Start URLs")}</label>
        <label class="toggle">
          <input
            type="checkbox"
            class="checkbox"
            name="blockImages"
            checked={!!form.blockImages}
            onChange={(e) =>
              patch({
                blockImages: (e.currentTarget as HTMLInputElement).checked
                  ? "1"
                  : "",
              })
            }
          />
          {t("不加载图片", "Block image requests")}
        </label>
      </h2>
      <textarea
        {...textInput}
        id="startUrls"
        name="entry"
        class="textarea"
        rows={3}
        wrap="off"
        placeholder={"https://example.com/\nhttps://example.org/"}
        value={form.entry}
        onInput={(e) =>
          patch({ entry: (e.currentTarget as HTMLTextAreaElement).value })
        }
      />
    </section>
  );
}
