import { expect, it } from "vitest";
import { isString, listOf, listsOf, recordOf, withDefaults } from "./shape";

it("keeps what can be used and replaces the rest", () => {
  expect(listOf(["a", 1, null, "b"], isString)).toEqual(["a", "b"]);
  expect(listOf("a", isString)).toEqual([]);
  expect(recordOf({ a: "x", b: 2 }, isString)).toEqual({ a: "x" });
  expect(recordOf(["x"], isString)).toEqual({});
  expect(listsOf({ a: ["x", 1], b: null }, isString)).toEqual({ a: ["x"] });

  const defaults = { name: "origin", every: null as number | null, on: true };
  expect(withDefaults({ name: "fork", every: 5, on: false }, defaults)).toEqual(
    { name: "fork", every: 5, on: false },
  );
  for (const broken of [
    null,
    "x",
    [],
    { name: 1, every: "5", on: null, unknown: 1 },
  ])
    expect(withDefaults(broken, defaults)).toEqual(defaults);
});
