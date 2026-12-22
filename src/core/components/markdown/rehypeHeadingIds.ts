export interface HastNode {
  type: string;
  tagName?: string;
  value?: string;
  properties?: Record<string, unknown>;
  children?: HastNode[];
}

const textOf = (node: HastNode): string =>
  node.value ?? (node.children ?? []).map(textOf).join("");

/** GitHub-style heading slug: "Set up & Run" => "set-up--run" */
const slugify = (text: string): string =>
  text
    .trim()
    .toLowerCase()
    .replace(/[^\p{L}\p{M}\p{N}\p{Pc}\- ]/gu, "")
    .replace(/ /g, "-");

/**
 * Give headings the ids that `[link](#heading)` expects, prefixed like the
 * footnote ids so that they cannot clash with the ids of the app itself.
 */
export function rehypeHeadingIds() {
  return (tree: unknown) => {
    const seen = new Map<string, number>();
    const visit = (node: HastNode) => {
      if (/^h[1-6]$/.test(node.tagName ?? "") && !node.properties?.id) {
        const slug = slugify(textOf(node));
        const count = seen.get(slug) ?? 0;
        seen.set(slug, count + 1);
        node.properties = {
          ...node.properties,
          id: `user-content-${count ? `${slug}-${count}` : slug}`,
        };
      }
      node.children?.forEach(visit);
    };
    visit(tree as HastNode);
  };
}
