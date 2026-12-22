import { createContext, useContext } from "react";
import type { TypedBlade } from "./navigation/types";

export interface BladeContextValue {
  /** The blade this component is rendered in. */
  blade: TypedBlade;
  index: number;
  /** The blade opened from this one, if any. */
  child?: TypedBlade;
}

export const BladeContext = createContext<BladeContextValue | null>(null);

/** The blade around this component; null in the header, sidebar and dialogs. */
export function useBlade(): BladeContextValue | null {
  return useContext(BladeContext);
}

/**
 * Props of the blade opened from this one when it is of the given type, so a
 * list can show which of its items is open.
 */
export function useOpenChildProps(
  ...types: string[]
): Record<string, unknown> | undefined {
  const child = useContext(BladeContext)?.child;
  return child && types.includes(child.type)
    ? (child.props as Record<string, unknown>)
    : undefined;
}
