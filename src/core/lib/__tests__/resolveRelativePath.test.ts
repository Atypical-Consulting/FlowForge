import { resolveRelativePath } from "../resolveRelativePath";

describe("resolveRelativePath", () => {
  it.each([
    ["docs/guide.md", "../README.md", "README.md"],
    ["docs/guide.md", "API.md#usage", "docs/API.md"],
    ["docs/guide.md", "logo.png?raw=true", "docs/logo.png"],
    ["docs/guide.md", "my%20notes/%C3%A9t%C3%A9.md", "docs/my notes/été.md"],
    ["docs/guide.md", "/CONTRIBUTING.md", "CONTRIBUTING.md"],
    ["docs/guide.md", "100%.md", "docs/100%.md"],
  ])("from %s, %s is %s", (file, link, expected) => {
    expect(resolveRelativePath(file, link)).toBe(expected);
  });
});
