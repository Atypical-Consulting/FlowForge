import { describe, expect, it } from "vitest";
import type { ResolutionChoice } from "../types";
import { buildResolvedContent, parseConflictMarkers } from "./conflictParser";

const resolve = (content: string, ...choices: (ResolutionChoice | null)[]) =>
  buildResolvedContent(
    content,
    parseConflictMarkers(content).map((h, i) => ({
      ...h,
      resolution: choices[i],
    })),
  );

const TWO =
  "a\n<<<<<<< HEAD\no1\n=======\nt1\n>>>>>>> x\nb\n<<<<<<< HEAD\no2\n=======\nt2\n>>>>>>> x\nc\n";

describe("conflict markers", () => {
  it("resolves each conflict on its own", () => {
    expect(resolve(TWO, "theirs", "both")).toBe("a\nt1\nb\no2\nt2\nc\n");
    expect(resolve(TWO, null, "ours")).toBe(
      "a\n<<<<<<< HEAD\no1\n=======\nt1\n>>>>>>> x\nb\no2\nc\n",
    );
  });

  it("keeps CRLF line endings and blank lines", () => {
    expect(
      resolve("<<<<<<< HEAD\r\n\r\n=======\r\nt\r\n>>>>>>> x\r\nz\r\n", "ours"),
    ).toBe("\r\nz\r\n");
  });

  it("leaves the diff3 ancestor out", () => {
    expect(
      resolve(
        "<<<<<<< HEAD\no\n||||||| 123\nbase\n=======\nt\n>>>>>>> x\n",
        "both",
      ),
    ).toBe("o\nt\n");
  });

  it("does not take a longer underline for a marker", () => {
    expect(
      resolve("<<<<<<< HEAD\nTitle\n========\n=======\nt\n>>>>>>> x\n", "ours"),
    ).toBe("Title\n========\n");
    expect(parseConflictMarkers("Title\n=======\ntext\n")).toEqual([]);
  });
});
