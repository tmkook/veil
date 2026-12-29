import type { Hono } from "hono";
export type ServerConfig = {
  desktopSecret?: string;
  host: string;
  port: number;
  origin: string;
};
export function registerMiddleware(
  app: Hono,
  { desktopSecret, host, port, origin }: ServerConfig,
) {
  app.use("*", async (c, next) => {
    if (
      (desktopSecret &&
        !c.req
          .header("cookie")
          ?.split(/;\s*/)
          .includes("studio_session=" + desktopSecret)) ||
      new URL(c.req.url).origin !== origin ||
      c.req.header("host") !== host + ":" + port ||
      (c.req.method !== "GET" && c.req.header("origin") !== origin)
    )
      return c.text("Forbidden", 403);
    // Static assets return native Responses. Apply headers to the final response.
    await next();
    c.header("Cache-Control", "no-store");
    c.header(
      "Content-Security-Policy",
      "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; connect-src 'self'; img-src 'self' data:; form-action 'self'; frame-ancestors 'none'",
    );
  });
}
