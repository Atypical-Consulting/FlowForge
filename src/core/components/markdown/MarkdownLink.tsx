import { openUrl } from "@tauri-apps/plugin-opener";
import type { AnchorHTMLAttributes } from "react";
import { getBladeRegistration } from "@/framework/layout/bladeRegistry";
import { toast } from "@/framework/stores/toast";
import { commands } from "../../../bindings";
import { useBladeNavigation } from "../../hooks/useBladeNavigation";
import { bladeTypeForFile } from "../../lib/fileDispatch";
import { resolveRelativePath } from "../../lib/resolveRelativePath";

interface MarkdownLinkProps extends AnchorHTMLAttributes<HTMLAnchorElement> {
  /** Current file path for resolving relative links */
  currentFilePath: string;
}

function decodeFragment(fragment: string): string {
  try {
    return decodeURIComponent(fragment);
  } catch {
    return fragment;
  }
}

export function MarkdownLink({
  href,
  children,
  currentFilePath,
  ...props
}: MarkdownLinkProps) {
  const { bladeStack, popToIndex, replaceBlade, pushBlade } =
    useBladeNavigation();

  const handleClick = async (e: React.MouseEvent) => {
    e.preventDefault();
    if (!href) return;

    // Anchor links (same page)
    if (href.startsWith("#")) {
      const name = decodeFragment(href.slice(1)).replace(/^user-content-/, "");
      // Several documents can be on screen (issue comments): stay in this one
      e.currentTarget
        .closest("[data-markdown-root]")
        ?.querySelector(`[id=${JSON.stringify(`user-content-${name}`)}]`)
        ?.scrollIntoView();
      return;
    }

    // External links (https:, mailto:, ...; the sanitizer dropped unsafe ones)
    if (/^([a-z][a-z\d+.-]*:|\/\/)/i.test(href)) {
      const url = href.startsWith("//") ? `https:${href}` : href;
      try {
        await openUrl(url);
      } catch (error) {
        toast.error(`Could not open ${url}: ${String(error)}`);
      }
      return;
    }

    // Relative links
    const resolvedPath = resolveRelativePath(currentFilePath, href);

    if (/\.mdx?$/i.test(resolvedPath)) {
      // Markdown link → replace current blade
      replaceBlade({
        type: "viewer-markdown",
        title: resolvedPath.split("/").pop() || "Markdown",
        props: { filePath: resolvedPath },
      });
      return;
    }

    // Other link → ask the backend whether it is a file or a directory
    const title = resolvedPath.split("/").pop() || "Repository Browser";
    const parent = resolvedPath.split("/").slice(0, -1).join("/");
    const listing = await commands.listRepoFiles(parent);
    const isFile =
      listing.status === "ok" &&
      listing.data.some((f) => f.path === resolvedPath && !f.isDir);

    if (isFile) {
      const viewer = bladeTypeForFile(resolvedPath, "browse");
      pushBlade({
        // The viewer's extension may be disabled
        type: getBladeRegistration(viewer) ? viewer : "viewer-plaintext",
        title,
        props: { filePath: resolvedPath },
      });
      return;
    }

    const browser = {
      type: "repo-browser" as const,
      title,
      props: { path: resolvedPath },
    };
    // The browser is a singleton: go back to the open one instead of pushing
    const openIndex = bladeStack.findIndex((b) => b.type === "repo-browser");
    if (openIndex >= 0) {
      popToIndex(openIndex);
      replaceBlade(browser);
    } else {
      pushBlade(browser);
    }
  };

  return (
    <a
      href={href}
      onClick={handleClick}
      className="text-ctp-blue hover:text-ctp-sapphire underline underline-offset-2 cursor-pointer"
      {...props}
    >
      {children}
    </a>
  );
}
