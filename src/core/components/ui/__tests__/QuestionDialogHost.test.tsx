import { act, fireEvent, render, screen } from "@testing-library/react";
import { useToastStore } from "@/framework/stores/toast";
import type { SyncProgress } from "../../../../bindings";
import { runSync } from "../../../lib/syncRemote";
import { ok } from "../../../test-utils/mocks/tauri-commands";
import { QuestionDialogHost } from "../QuestionDialogHost";

type Listener = { onmessage: (progress: SyncProgress) => void };
const mocks = vi.hoisted(() => ({
  getRemotes: vi.fn(),
  pushToRemote: vi.fn(),
  answerQuestion: vi.fn(),
  cancelSync: vi.fn(),
}));
vi.mock("../../../../bindings", () => ({ commands: mocks }));
vi.mock("@tauri-apps/api/core", () => ({ Channel: class {} }));

/** Push, until ssh asks for `prompt`. Returns what ends the push. */
async function pushThatAsks(prompt: string) {
  render(<QuestionDialogHost />);
  mocks.getRemotes.mockResolvedValue(ok([{ name: "origin", url: "" }]));
  let end!: (result: unknown) => void;
  mocks.pushToRemote.mockReturnValue(
    new Promise((resolve) => {
      end = resolve;
    }),
  );
  const push = runSync("push");
  await vi.waitFor(() => expect(mocks.pushToRemote).toHaveBeenCalled());
  const channel: Listener = mocks.pushToRemote.mock.lastCall?.[1];
  act(() => channel.onmessage({ event: "question", data: { id: 7, prompt } }));
  return () =>
    act(async () => {
      end({ status: "error", error: { type: "Cancelled", message: "" } });
      await push;
    });
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.answerQuestion.mockResolvedValue(ok(null));
  mocks.cancelSync.mockResolvedValue(ok(null));
});

it("sends the passphrase that is typed, hidden", async () => {
  const end = await pushThatAsks("Enter passphrase for key '/k':");
  const field = screen.getByLabelText("Enter passphrase for key '/k':");
  expect(field).toHaveAttribute("type", "password");
  expect(field).toHaveFocus();
  fireEvent.change(field, { target: { value: " secret" } });
  fireEvent.click(screen.getByRole("button", { name: "Continue" }));
  expect(mocks.answerQuestion).toHaveBeenCalledWith(7, " secret");
  expect(mocks.cancelSync).not.toHaveBeenCalled();
  await end();
});

it("stops the push when it is cancelled", async () => {
  const end = await pushThatAsks("Username for 'https://host':");
  expect(screen.getByLabelText(/^Username/)).toHaveAttribute("type", "text");
  fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
  expect(mocks.cancelSync).toHaveBeenCalledOnce();
  expect(mocks.answerQuestion).not.toHaveBeenCalled();
  await end();
});

it("goes away with the push that asked", async () => {
  const end = await pushThatAsks("Password for 'https://me@host':");
  await end();
  await vi.waitFor(() =>
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument(),
  );
});

it("says when the answer could not be given", async () => {
  mocks.answerQuestion.mockRejectedValue(new Error("gone"));
  const end = await pushThatAsks("Password:");
  fireEvent.click(screen.getByRole("button", { name: "Continue" }));
  await vi.waitFor(() =>
    expect(useToastStore.getState().toasts.map((t) => t.message)).toContain(
      "The answer could not be given: Error: gone",
    ),
  );
  await end();
});
