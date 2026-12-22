import Markdown, { defaultUrlTransform } from "react-markdown";
import rehypeHighlight from "rehype-highlight";
import rehypeSanitize, { defaultSchema } from "rehype-sanitize";
import remarkGfm from "remark-gfm";
// Variable-based variant: follows the active flavour via the --ctp-* variables
// mapped in src/index.css (Latte in light mode, Mocha in dark mode).
import "@catppuccin/highlightjs/css/catppuccin-variables.css";
import { useMemo } from "react";
import { createMarkdownComponents } from "./markdownComponents";
import { rehypeDirection } from "./rehypeDirection";
import { rehypeHeadingIds } from "./rehypeHeadingIds";
import { rehypeRawHtml } from "./rehypeRawHtml";

/**
 * Sanitize schema that allows highlight.js class names.
 * Based on GitHub's default schema with hljs-* and language-* classes allowed.
 */
const sanitizeSchema = {
  ...defaultSchema,
  // remark-rehype (footnotes) and rehypeRawHtml already prefix every id; a second
  // prefix would break the links to them.
  clobberPrefix: "",
  // Only images reach here with a data: URL, see urlTransform
  protocols: {
    ...defaultSchema.protocols,
    src: [...(defaultSchema.protocols?.src ?? []), "data"],
  },
  attributes: {
    ...defaultSchema.attributes,
    code: [
      ...(defaultSchema.attributes?.code || []),
      ["className", /^hljs-/, /^language-/],
    ],
    span: [...(defaultSchema.attributes?.span || []), ["className", /^hljs-/]],
  },
};

/** Images may be embedded (data:image/...); they cannot run scripts in <img>. */
const urlTransform = (url: string, key: string) =>
  key === "src" && url.startsWith("data:image/")
    ? url
    : defaultUrlTransform(url);

interface MarkdownRendererProps {
  /** Markdown content string */
  content: string;
  /** Current file path for resolving relative links/images. Empty string if not file-based. */
  currentFilePath?: string;
  /** Additional CSS class for the wrapper */
  className?: string;
}

/**
 * Reusable markdown renderer with GFM support, syntax highlighting,
 * raw HTML behind an allow-list, and Catppuccin-themed styling.
 *
 * Used by:
 * - ViewerMarkdownBlade (standalone markdown file preview)
 * - DiffBlade (markdown toggle preview)
 */
export function MarkdownRenderer({
  content,
  currentFilePath = "",
  className,
}: MarkdownRendererProps) {
  const components = useMemo(
    () => createMarkdownComponents(currentFilePath),
    [currentFilePath],
  );

  return (
    <div className={className} data-markdown-root>
      <Markdown
        remarkPlugins={[remarkGfm]}
        rehypePlugins={[
          rehypeRawHtml,
          rehypeHighlight,
          [rehypeSanitize, sanitizeSchema],
          rehypeHeadingIds,
          rehypeDirection,
        ]}
        urlTransform={urlTransform}
        components={components}
      >
        {content}
      </Markdown>
    </div>
  );
}
