import { dirname } from "node:path";
import type { Hono } from "hono";
export async function registerAssets(app: Hono) {
  const srcDir = dirname(import.meta.dir);
  const packed = Bun.file(srcDir + "/ui.js");
  const ui = (await packed.exists())
    ? packed
    : await (async () => {
        const build = await Bun.build({
          entrypoints: [srcDir + "/ui/main.tsx"],
          target: "browser",
          minify: true,
        });
        if (!build.success) throw new AggregateError(build.logs);
        return build.outputs[0];
      })();
  const styles = Bun.file(srcDir + "/basecoat.css");
  app.get(
    "/ui.js",
    () =>
      new Response(ui, {
        headers: { "Content-Type": "text/javascript" },
      }),
  );
  app.get(
    "/ui.css",
    () => new Response(Bun.file(srcDir + "/ui/styles/main.css")),
  );
  app.get(
    "/icon.png",
    () =>
      new Response(Bun.file(srcDir + "/assets/veil-icon.png"), {
        headers: { "Content-Type": "image/png" },
      }),
  );
  app.get(
    "/basecoat.css",
    async () =>
      new Response(
        (await styles.exists())
          ? styles
          : Bun.file(
              srcDir +
                "/../node_modules/basecoat-css/dist/basecoat.cdn.min.css",
            ),
      ),
  );
  app.get("/", (c) =>
    c.html(
      <html lang="zh-CN">
        <head>
          <meta charset="utf-8" />
          <meta name="viewport" content="width=device-width,initial-scale=1" />
          <title>Veil</title>
          <link rel="icon" type="image/png" href="/icon.png" />
          <link rel="stylesheet" href="/basecoat.css" />
          <link rel="stylesheet" href="/ui.css" />
        </head>
        <body>
          <div id="app"></div>
          <script type="module" src="/ui.js"></script>
        </body>
      </html>,
    ),
  );
}
