import { formatBytes } from "./formatBytes";

it.each([
  [512, "512 B"],
  [1536, "1.5 KB"],
  [5 * 1024 ** 2, "5.0 MB"],
  [3.5 * 1024 ** 3, "3.5 GB"],
])("writes %d bytes as %s", (bytes, text) => {
  expect(formatBytes(bytes)).toBe(text);
});
