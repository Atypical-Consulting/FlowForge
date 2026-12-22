import { expect, it, vi } from "vitest";
import { useToastStore } from "@/framework/stores/toast";
import { copyText } from "./copyText";

it("says so when the clipboard refuses", async () => {
  const writeText = vi.fn().mockRejectedValueOnce(new Error("not allowed"));
  vi.stubGlobal("navigator", { clipboard: { writeText } });
  expect(await copyText("x")).toBe(false);
  expect(useToastStore.getState().toasts.at(-1)?.message).toBe(
    "Could not copy to the clipboard: not allowed",
  );
  writeText.mockResolvedValueOnce(undefined);
  expect(await copyText("x")).toBe(true);
  vi.unstubAllGlobals();
});
