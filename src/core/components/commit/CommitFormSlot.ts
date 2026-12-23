import { createContext } from "react";

/**
 * Takes the element of the Changes blade that receives the commit form. The
 * form itself stays mounted above the blades: a message, an amend or a commit
 * in progress survives a look at History.
 */
export const CommitFormSlotContext = createContext<
  (element: HTMLElement | null) => void
>(() => {});
