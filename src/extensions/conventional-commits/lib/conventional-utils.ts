import type { CommitType } from "../../../bindings";

/**
 * Parts of a conventional commit message.
 */
export interface ConventionalMessageParts {
  commitType: CommitType | "";
  scope: string;
  description: string;
  body: string;
  isBreaking: boolean;
  breakingDescription: string;
}

/**
 * Build a conventional commit message from its constituent parts.
 *
 * Returns an empty string if `commitType` or `description` is falsy.
 */
export function buildCommitMessage(parts: ConventionalMessageParts): string {
  const {
    commitType,
    scope,
    description,
    body,
    isBreaking,
    breakingDescription,
  } = parts;

  if (!commitType || !description) {
    return "";
  }

  // Build header: type(scope)!: description
  let header = commitType;
  if (scope) header += `(${scope})`;
  if (isBreaking) header += "!";
  header += `: ${description}`;

  // Build full message
  let message = header;
  if (body) {
    message += `\n\n${body}`;
  }
  if (isBreaking && breakingDescription) {
    message += `\n\nBREAKING CHANGE: ${breakingDescription}`;
  }

  return message;
}

/**
 * Regex for parsing the subject line of a conventional commit.
 */
const CC_SUBJECT_REGEX =
  /^(feat|fix|docs|style|refactor|perf|test|chore|ci|build|revert)(\(([^)]+)\))?(!)?\s*:\s*(.+)/;

/**
 * Parse a full commit message string into ConventionalMessageParts.
 *
 * Returns `null` if the message does not match conventional commit format.
 */
export function parseConventionalMessage(
  message: string,
): ConventionalMessageParts | null {
  if (!message) return null;

  const lines = message.split("\n");
  const subjectLine = lines[0];

  const match = subjectLine.match(CC_SUBJECT_REGEX);
  if (!match) return null;

  const commitType = match[1] as CommitType;
  const scope = match[3] || "";
  const bangBreaking = match[4] === "!";
  const description = match[5].trim();

  // The footer runs to the end of the message, trailers included, so that
  // rebuilding an amended message neither drops nor reorders anything.
  const [body, footer] = lines
    .slice(1)
    .join("\n")
    .split(/^BREAKING[ -]CHANGE: ([\s\S]*)/m);
  const breakingDescription = (footer ?? "").trim();
  const isBreaking = bangBreaking || footer !== undefined;

  return {
    commitType,
    scope,
    description,
    body: body.trim(),
    isBreaking,
    breakingDescription,
  };
}
