/**
 * Client-side branch (or tag) name validation, mirroring the rules of
 * `git check-ref-format --branch` so obviously invalid names are flagged as
 * the user types. The backend (`git2::Branch::name_is_valid`) remains the
 * authority: anything that passes here can still be rejected server-side.
 *
 * Returns a human-readable reason, or `null` when the name looks valid.
 */
export function validateBranchName(
  name: string,
  kind: "Branch" | "Tag" = "Branch",
): string | null {
  if (name.length === 0) {
    return `${kind} name cannot be empty`;
  }
  // biome-ignore lint/suspicious/noControlCharactersInRegex: control chars are exactly what git forbids
  if (/[\s\x00-\x1f\x7f]/.test(name)) {
    return `${kind} name cannot contain spaces or control characters`;
  }
  if (/[~^:?*[\\]/.test(name)) {
    return `${kind} name cannot contain ~ ^ : ? * [ or \\`;
  }
  if (name.includes("..")) {
    return `${kind} name cannot contain '..'`;
  }
  if (name.includes("@{")) {
    return `${kind} name cannot contain '@{'`;
  }
  if (name === "@") {
    return `'@' is not a valid ${kind.toLowerCase()} name`;
  }
  if (name.startsWith("-")) {
    return `${kind} name cannot start with '-'`;
  }
  if (name.startsWith("/") || name.endsWith("/") || name.includes("//")) {
    return `${kind} name cannot start or end with '/' or contain '//'`;
  }
  if (name.endsWith(".")) {
    return `${kind} name cannot end with '.'`;
  }
  if (
    name
      .split("/")
      .some((part) => part.startsWith(".") || part.endsWith(".lock"))
  ) {
    return `${kind} name segments cannot start with '.' or end with '.lock'`;
  }
  return null;
}
