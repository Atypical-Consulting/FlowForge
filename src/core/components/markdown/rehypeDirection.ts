import type { HastNode } from "./rehypeHeadingIds";

const BLOCKS = /^(h[1-6]|p|ul|ol|blockquote|table|details|summary|div)$/;

/**
 * Let each block follow its own text, so that Arabic and Hebrew are read from
 * right to left. Code never is, and what the author has set stays.
 */
export function rehypeDirection() {
  return (tree: unknown) => {
    const visit = (node: HastNode) => {
      if (node.properties?.dir) return;
      const dir =
        node.tagName === "pre"
          ? "ltr"
          : BLOCKS.test(node.tagName ?? "") && "auto";
      if (dir) node.properties = { ...node.properties, dir };
      node.children?.forEach(visit);
    };
    visit(tree as HastNode);
  };
}
