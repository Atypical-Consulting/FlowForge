/**
 * Resolve a relative path against a file's directory.
 *
 * Examples:
 *   resolveRelativePath("docs/guide.md", "./API.md") => "docs/API.md"
 *   resolveRelativePath("docs/guide.md", "../README.md") => "README.md"
 *   resolveRelativePath("guide.md", "./images/logo.png") => "images/logo.png"
 *   resolveRelativePath("a/b/c.md", "../../d.md") => "d.md"
 *   resolveRelativePath("docs/guide.md", "/my%20notes.md#top") => "my notes.md"
 *
 * Used by MarkdownRenderer to resolve relative links and image paths.
 */
export function resolveRelativePath(
  currentFile: string,
  relativePath: string,
): string {
  // Links are URLs: drop the ?query and #fragment, then undo %-encoding
  let rel = relativePath.replace(/[?#].*$/s, "");
  try {
    rel = decodeURIComponent(rel);
  } catch {
    // A bare "%" is not an escape sequence — keep the path as written
  }

  // Get the directory of the current file (a leading "/" means the repo root)
  const dir =
    currentFile.includes("/") && !rel.startsWith("/")
      ? currentFile.substring(0, currentFile.lastIndexOf("/"))
      : "";

  // Combine directory and relative path
  const combined = dir ? `${dir}/${rel}` : rel;

  // Normalize: resolve . and .. segments
  const parts = combined.split("/");
  const resolved: string[] = [];
  for (const part of parts) {
    if (part === "..") {
      resolved.pop();
    } else if (part !== "." && part !== "") {
      resolved.push(part);
    }
  }

  return resolved.join("/");
}
