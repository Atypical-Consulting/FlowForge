import { getBladeRegistration } from "./bladeRegistry";
import type { BladePropsMap, CoreBladeType } from "./bladeTypes";
import { getNavigationActor } from "./navigation/context";

/**
 * Where a blade opened from outside the blades (sidebar, header, palette)
 * goes: on top, but in place of a blade of the same kind, so that picking one
 * tag after another does not stack their commits.
 */
export function outsideOrigin(type: string): string | undefined {
  const { bladeStack } = getNavigationActor().getSnapshot().context;
  const top = bladeStack[bladeStack.length - 1];
  return bladeStack.length > 1 && top.type === type
    ? bladeStack[bladeStack.length - 2].id
    : undefined;
}

/**
 * Open a core blade with type-safe props, from outside the blades. Inside one,
 * use `useBladeNavigation`: it knows which blade the new one belongs to.
 */
export function openBlade<K extends CoreBladeType>(
  type: K,
  props: BladePropsMap[K],
  title?: string,
): void;
/** Open an extension blade with arbitrary props */
export function openBlade(
  type: string,
  props: Record<string, unknown>,
  title?: string,
): void;
export function openBlade(
  type: string,
  props: Record<string, unknown>,
  title?: string,
): void {
  const reg = getBladeRegistration(type);
  const resolvedTitle =
    title ??
    (typeof reg?.defaultTitle === "function"
      ? reg.defaultTitle(props as any)
      : (reg?.defaultTitle ?? type));

  getNavigationActor().send({
    type: "PUSH_BLADE",
    bladeType: type as any,
    title: resolvedTitle,
    props,
    from: outsideOrigin(type),
  });
}
