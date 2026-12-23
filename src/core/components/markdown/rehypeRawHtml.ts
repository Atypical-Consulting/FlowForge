import type { HastNode } from "./rehypeHeadingIds";

/** Attributes kept from raw HTML; everything else (on*, style, class...) goes. */
const ATTRIBUTES = new Map([
  ["align", "align"],
  ["alt", "alt"],
  ["colspan", "colSpan"],
  ["dir", "dir"],
  ["height", "height"],
  ["href", "href"],
  ["id", "id"],
  // <a name="setup"> is the old way to write an anchor
  ["name", "id"],
  ["open", "open"],
  ["rowspan", "rowSpan"],
  ["src", "src"],
  ["start", "start"],
  ["title", "title"],
  ["valign", "vAlign"],
  ["width", "width"],
]);

/** Tags GitHub shows as text: they would swallow the rest of the document. */
const SHOWN_AS_TEXT =
  /<(?=\/?(?:iframe|noembed|noframes|plaintext|script|style|textarea|title|xmp)\b)/gi;

function toHast(node: Node, slots: (HastNode | undefined)[]): HastNode[] {
  if (node.nodeType === Node.TEXT_NODE)
    return [{ type: "text", value: node.nodeValue ?? "" }];
  if (!(node.nodeType === Node.ELEMENT_NODE)) return [];

  const element = node as Element;
  const tagName = element.localName;
  if (tagName === "template") {
    const index = Number(element.getAttribute("data-slot") ?? -1);
    const original = slots[index];
    slots[index] = undefined;
    return original ? [original] : [];
  }

  const properties: Record<string, unknown> = {};
  for (const { name, value } of element.attributes) {
    const property = ATTRIBUTES.get(name);
    if (!property) continue;
    if (property === "open") properties.open = true;
    // Same prefix as headings: cannot clash with the ids of the app itself
    else if (property === "id") properties.id = `user-content-${value}`;
    else properties[property] = value;
  }
  const children = [...element.childNodes].flatMap((c) => toHast(c, slots));
  return [{ type: "element", tagName, properties, children }];
}

/**
 * Turn the raw HTML of a document (`<details>`, `<img width>`, `<p align>`...)
 * into nodes that the sanitizer can check. A tag opened in one raw node is often
 * closed in another one with Markdown in between, so the children of a parent are
 * parsed together, with a placeholder for each child that is not HTML.
 * The browser's own parser does the work: it runs no script and loads nothing.
 */
export function rehypeRawHtml() {
  return (tree: unknown) => {
    const visit = (node: HastNode) => {
      const children = node.children;
      if (!children) return;
      children.forEach(visit);
      if (!children.some((c) => c.type === "raw")) return;

      const slots: (HastNode | undefined)[] = [];
      const html = children.map((child) => {
        if (child.type === "raw")
          return (child.value ?? "").replace(SHOWN_AS_TEXT, "&lt;");
        return `<template data-slot="${slots.push(child) - 1}"></template>`;
      });
      const { body } = new DOMParser().parseFromString(
        `<body>${html.join("")}`,
        "text/html",
      );
      const parsed = [...body.childNodes].flatMap((c) => toHast(c, slots));
      // Broken HTML can swallow what follows it: then show its source instead
      node.children = slots.some(Boolean)
        ? children.map((c) => (c.type === "raw" ? { ...c, type: "text" } : c))
        : parsed;
    };
    visit(tree as HastNode);
  };
}
