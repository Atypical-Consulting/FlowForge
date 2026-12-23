import type { GitError } from "../../bindings";
import { getErrorMessage } from "./errors";

/**
 * Reject when a backend call failed. The generated bindings *resolve* with an
 * error status instead, which a mutation would take for a success.
 */
export async function orThrow<T>(
  call: Promise<
    { status: "ok"; data: T } | { status: "error"; error: GitError }
  >,
): Promise<T> {
  const result = await call;
  if (result.status === "error") throw new Error(getErrorMessage(result.error));
  return result.data;
}
