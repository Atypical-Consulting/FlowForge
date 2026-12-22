import { beforeEach, expect, it, vi } from "vitest";
import { useConfirmStore } from "@/framework/stores/confirm";
import { useToastStore } from "@/framework/stores/toast";

const mockCommands = vi.hoisted(() => ({
  listConflictFiles: vi.fn(),
  getConflictContent: vi.fn(),
  getFileDiff: vi.fn(),
}));
vi.mock("../../bindings", () => ({ commands: mockCommands }));

const openBlade = vi.hoisted(() => vi.fn());
vi.mock("@/framework/layout/bladeOpener", () => ({ openBlade }));

import { confirmConflicts } from "./confirmConflicts";

const ok = (data: unknown) => ({ status: "ok", data });
const failed = {
  status: "error",
  error: { type: "OperationFailed", message: "unreadable" },
};
const MARKED = "a\n<<<<<<< HEAD\no\n=======\nt\n>>>>>>> x\n";

function conflict(
  content: string,
  sides: { ours: string | null; theirs: string | null } = {
    ours: "o\n",
    theirs: "t\n",
  },
) {
  mockCommands.listConflictFiles.mockResolvedValue(ok(["a.txt"]));
  mockCommands.getConflictContent.mockResolvedValue(ok(sides));
  mockCommands.getFileDiff.mockResolvedValue(
    ok({ newContent: content, isBinary: false }),
  );
}
const pending = () => useConfirmStore.getState().pending;

beforeEach(() => {
  vi.clearAllMocks();
  useConfirmStore.setState({ pending: null });
  useToastStore.setState({ toasts: [] });
});

it("asks while conflict markers remain, and offers the resolver", async () => {
  conflict(MARKED);
  const answer = confirmConflicts(["a.txt"]);
  await vi.waitFor(() => expect(pending()?.description).toContain("a.txt"));
  useConfirmStore.getState().settle(false);
  expect(await answer).toBe(false);

  useToastStore.getState().toasts[0].action?.onClick();
  expect(openBlade).toHaveBeenCalledWith("conflict-resolution", {
    filePath: "a.txt",
  });
});

it("goes on once told to", async () => {
  conflict(MARKED);
  const answer = confirmConflicts();
  await vi.waitFor(() => expect(pending()).not.toBeNull());
  useConfirmStore.getState().settle(true);
  expect(await answer).toBe(true);
});

it.each([
  [
    "a file one side deleted, as git left it",
    "o\n",
    { ours: "o\n", theirs: null },
  ],
])("asks about %s", async (_, content, sides) => {
  conflict(content, sides);
  confirmConflicts();
  await vi.waitFor(() => expect(pending()).not.toBeNull());
});

it("asks when the file cannot be read", async () => {
  conflict("");
  mockCommands.getFileDiff.mockResolvedValue(failed);
  confirmConflicts();
  await vi.waitFor(() => expect(pending()).not.toBeNull());
});

it("does not ask about a conflict settled in another editor", async () => {
  conflict("a\nmerged\n");
  expect(await confirmConflicts(["a.txt"])).toBe(true);
  expect(pending()).toBeNull();
});

it("leaves out the files that are not being staged", async () => {
  conflict(MARKED);
  expect(await confirmConflicts(["b.txt"])).toBe(true);
});
