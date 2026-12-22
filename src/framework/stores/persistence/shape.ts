/*
 * The settings file outlives the version that wrote it and can be edited by
 * hand: what is read from it may have any shape. These keep the usable part,
 * so one bad value never stops the app from starting.
 */

export const isString = (v: unknown): v is string => typeof v === "string";
export const isNumber = (v: unknown): v is number => Number.isFinite(v);
export const isBoolean = (v: unknown): v is boolean => typeof v === "boolean";

const entriesOf = (saved: unknown): [string, unknown][] =>
  saved && typeof saved === "object" && !Array.isArray(saved)
    ? Object.entries(saved)
    : [];

export function listOf<T>(saved: unknown, isItem: (v: unknown) => v is T): T[] {
  return Array.isArray(saved) ? saved.filter(isItem) : [];
}

export function recordOf<T>(
  saved: unknown,
  isItem: (v: unknown) => v is T,
): Record<string, T> {
  return Object.fromEntries(
    entriesOf(saved).filter((e): e is [string, T] => isItem(e[1])),
  );
}

export function listsOf<T>(
  saved: unknown,
  isItem: (v: unknown) => v is T,
): Record<string, T[]> {
  return Object.fromEntries(
    entriesOf(saved)
      .filter(([, items]) => Array.isArray(items))
      .map(([key, items]) => [key, listOf(items, isItem)]),
  );
}

/**
 * `defaults`, with every simple value that `saved` has and that is of the same
 * type. A default of null stands for an optional number.
 */
export function withDefaults<T extends object>(saved: unknown, defaults: T): T {
  const values = new Map(entriesOf(saved));
  return Object.fromEntries(
    Object.entries(defaults).map(([key, fallback]) => {
      const value = values.get(key);
      const isUsable =
        fallback === null
          ? isNumber(value)
          : typeof fallback !== "object" && typeof value === typeof fallback;
      return [key, isUsable ? value : fallback];
    }),
  ) as T;
}
