/** @jsxImportSource hono/jsx/dom */
import { createElement } from "hono/jsx/dom";
import type { IconNode } from "lucide";
export function icon(node: IconNode, size = 16) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      stroke-width="1.8"
      stroke-linecap="round"
      stroke-linejoin="round"
      aria-hidden="true"
    >
      {node.map(([tag, attrs]) => createElement(tag, attrs))}
    </svg>
  );
}
