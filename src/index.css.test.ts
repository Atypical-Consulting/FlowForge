import { readFileSync } from "node:fs";

const css = readFileSync("src/index.css", "utf8");
const tokens = (theme: string) =>
  Object.fromEntries(
    [
      ...css
        .slice(css.indexOf(`\n.${theme} {`))
        .split("}")[0]
        .matchAll(/--catppuccin-color-(\w+): (#\w{6})/g),
    ].map(([, name, hex]) => [name, rgb(hex)]),
  );
const rgb = (hex: string) =>
  [1, 3, 5].map((i) => Number.parseInt(hex.slice(i, i + 2), 16));
const luminance = (color: number[]) => {
  const [r, g, b] = color.map((v) =>
    v / 255 <= 0.03928 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4,
  );
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const contrast = (a: number[], b: number[]) => {
  const [low, high] = [luminance(a), luminance(b)].sort((x, y) => x - y);
  return (high + 0.05) / (low + 0.05);
};
const tint = (color: number[], on: number[]) =>
  color.map((v, i) => 0.2 * v + 0.8 * on[i]);

const GREYS = ["subtext1", "subtext0", "overlay1", "overlay0"];
const HUES = "green yellow peach red blue mauve teal sapphire".split(" ");

it("writes in colours that can be read, 4.5:1 or more", () => {
  const latte = tokens("latte");
  const [base, crust, surface0, surface1] = [
    "#eff1f5",
    "#dce0e8",
    "#ccd0da",
    "#bcc0cc",
  ].map(rgb);
  expect(contrast(latte.text, surface1)).toBeGreaterThanOrEqual(4.5);
  for (const name of GREYS) {
    expect(contrast(latte[name], surface0), name).toBeGreaterThanOrEqual(4.5);
  }
  for (const name of HUES) {
    const color = latte[name];
    expect(contrast(color, crust), name).toBeGreaterThanOrEqual(4.5);
    expect(contrast(color, tint(color, base)), name).toBeGreaterThanOrEqual(
      4.5,
    );
  }
  const mocha = tokens("mocha");
  for (const name of ["overlay0", "overlay1"]) {
    expect(contrast(mocha[name], rgb("#313244")), name).toBeGreaterThanOrEqual(
      4.5,
    );
  }
});

it("draws the edge of fields and switches at 3:1 or more", () => {
  for (const [theme, ...backgrounds] of [
    ["latte", "#eff1f5", "#e6e9ef", "#ccd0da"],
    ["mocha", "#1e1e2e", "#181825", "#313244"],
  ]) {
    const [, edge] =
      /--control-edge: (#\w{6})/.exec(
        css.slice(css.indexOf(`\n.${theme} {`)),
      ) ?? [];
    for (const background of backgrounds)
      expect(
        contrast(rgb(edge), rgb(background)),
        `${theme} ${background}`,
      ).toBeGreaterThanOrEqual(3);
  }
});
