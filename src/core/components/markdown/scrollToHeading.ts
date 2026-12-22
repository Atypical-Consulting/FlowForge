function decodeFragment(fragment: string): string {
  try {
    return decodeURIComponent(fragment);
  } catch {
    return fragment;
  }
}

/** Scroll the document in `root` to the heading or footnote of `#fragment`. */
export function scrollToHeading(
  root: Element | null | undefined,
  fragment: string,
) {
  const name = decodeFragment(fragment).replace(/^user-content-/, "");
  root
    ?.querySelector(`[id=${JSON.stringify(`user-content-${name}`)}]`)
    ?.scrollIntoView();
}
