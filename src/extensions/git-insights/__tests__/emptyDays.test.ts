import { describe, expect, it } from "vitest";
import { withEmptyDays } from "../lib/emptyDays";

describe("withEmptyDays", () => {
  it("adds the days without commits, over the end of a month", () => {
    expect(
      withEmptyDays([
        { date: "2026-02-27", count: 2 },
        { date: "2026-03-02", count: 1 },
      ]),
    ).toEqual([
      { date: "2026-02-27", count: 2 },
      { date: "2026-02-28", count: 0 },
      { date: "2026-03-01", count: 0 },
      { date: "2026-03-02", count: 1 },
    ]);
  });

  it("does not draw thousands of days for a commit dated in 2099", () => {
    const days = [
      { date: "2026-02-27", count: 2 },
      { date: "2099-01-01", count: 1 },
    ];
    expect(withEmptyDays(days)).toEqual(days);
    expect(withEmptyDays([])).toEqual([]);
  });
});
