import { getBladeRegistration, isSingletonBlade } from "./bladeRegistry";
import type { BladePropsMap, CoreBladeType } from "./bladeTypes";
import { getNavigationActor } from "./navigation/context";

/**
 * Where a blade opened from outside the blades (sidebar, header, palette)
 * goes: on top, but in place of a blade of the same kind, so that picking one
 * tag after another does not stack their commits. In the same way a tool
 * (Settings, Insights, Pull Requests...: the singletons) takes the place of the
 * tool that was open, and leaves what was being read before it.
 */
export function outsideOrigin(type: string): string | undefined {
  const { bladeStack } = getNavigationActor().getSnapshot().context;
  const top = bladeStack.length - 1;
  const replaced = isSingletonBlade(type)
    ? bladeStack.findIndex((b, i) => i > 0 && isSingletonBlade(b.type))
    : top > 0 && bladeStack[top].type === type
      ? top
      : -1;
  return replaced > 0 ? bladeStack[replaced - 1].id : undefined;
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
