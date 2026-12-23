import { composeGitignore } from "./gitignoreComposer";

describe("composeGitignore", () => {
  it("drops repeated rules but keeps those that differ by case", () => {
    expect(
      composeGitignore([
        { name: "Python", content: "env/\nENV/\n*.log" },
        { name: "Node", content: "*.log\nnode_modules/" },
      ]),
    ).toBe(
      "# === Python ===\nenv/\nENV/\n*.log\n\n# === Node ===\nnode_modules/\n",
    );
  });
});
