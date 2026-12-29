/** @jsxImportSource hono/jsx/dom */
import { render } from "hono/jsx/dom";
import { App } from "./app";
import { loadSnapshot } from "./api";
const initial = await loadSnapshot();
render(<App initial={initial} />, document.getElementById("app")!);
