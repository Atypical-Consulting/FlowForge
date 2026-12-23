import { describe, expect, it } from "vitest";
import { classifyBranch } from "./branchClassifier";

const config = {
  mainBranch: "trunk",
  developBranch: "integration",
  featurePrefix: "feat/",
  releasePrefix: "rel/",
  hotfixPrefix: "fix/",
};

describe("classifyBranch", () => {
  it.each([
    ["trunk", "main"],
    ["integration", "develop"],
    ["feat/login", "feature"],
    ["rel/1.0", "release"],
    ["fix/crash", "hotfix"],
    ["feature/old-style", "feature"],
    ["docs", "other"],
  ])("follows the repository's configuration for %s", (name, type) => {
    expect(classifyBranch(name, config)).toBe(type);
  });

  it("recognizes a branch of any remote", () => {
    expect(classifyBranch("upstream/develop", null, "upstream")).toBe(
      "develop",
    );
  });
});
