import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ConfirmDialogHost } from "@/core/components/ui/ConfirmDialogHost";
import { createStashEntry, ok } from "@/core/test-utils/mocks/tauri-commands";

vi.mock("../../../../bindings", () => ({
  commands: {
    listStashes: vi.fn(),
    stashSave: vi.fn(),
    stashApply: vi.fn(),
    stashPop: vi.fn(),
    stashDrop: vi.fn(),
  },
}));

import { commands } from "../../../../bindings";
import { StashList } from "../StashList";

const OID = createStashEntry().oid;
const DROP_MESSAGE = "Drop this stash? This cannot be undone.";

function renderStashList() {
  return render(
    <>
      <StashList showSaveDialog={false} onCloseSaveDialog={() => {}} />
      <ConfirmDialogHost />
    </>,
  );
}

describe("StashList drop confirmation", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(commands.listStashes).mockResolvedValue(
      ok([createStashEntry({ index: 0, message: "On main: wip" })]),
    );
    vi.mocked(commands.stashDrop).mockResolvedValue(ok(null));
  });

  it("asks for confirmation before dropping and does nothing on cancel", async () => {
    renderStashList();

    fireEvent.click(await screen.findByTitle("Drop (discard)"));

    const dialog = await screen.findByRole("alertdialog");
    expect(dialog).toHaveAccessibleDescription(DROP_MESSAGE);
    expect(commands.stashDrop).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));

    await waitFor(() =>
      expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument(),
    );
    expect(commands.stashDrop).not.toHaveBeenCalled();
  });

  it("drops the stash when the user confirms", async () => {
    renderStashList();

    fireEvent.click(await screen.findByTitle("Drop (discard)"));
    await screen.findByRole("alertdialog");

    const dropButton = screen.getByRole("button", { name: "Drop" });
    expect(dropButton).toHaveClass("bg-ctp-red");
    fireEvent.click(dropButton);

    await waitFor(() => expect(commands.stashDrop).toHaveBeenCalledWith(OID));
    expect(commands.stashDrop).toHaveBeenCalledTimes(1);
  });

  it("does not drop the stash when Escape is pressed", async () => {
    renderStashList();

    fireEvent.click(await screen.findByTitle("Drop (discard)"));
    await screen.findByRole("alertdialog");

    fireEvent.keyDown(document, { key: "Escape" });

    await waitFor(() =>
      expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument(),
    );
    expect(commands.stashDrop).not.toHaveBeenCalled();
  });

  it.each([
    ["Drop (discard)", "stashDrop"],
    ["Pop (apply and remove)", "stashPop"],
    ["Apply (keep stash)", "stashApply"],
  ] as const)(
    "%s acts on the clicked stash after the list shifted",
    async (title, command) => {
      vi.mocked(commands.stashPop).mockResolvedValue(ok(null));
      vi.mocked(commands.stashApply).mockResolvedValue(ok(null));
      const wanted = createStashEntry({ index: 0, oid: "aaa", message: "old" });
      vi.mocked(commands.listStashes).mockResolvedValue(ok([wanted]));
      renderStashList();
      const button = await screen.findByTitle(title);

      // `git stash` in a terminal: the wanted stash is now stash@{1}.
      vi.mocked(commands.listStashes).mockResolvedValue(
        ok([
          createStashEntry({ index: 0, oid: "bbb", message: "new" }),
          { ...wanted, index: 1 },
        ]),
      );
      fireEvent.click(button);
      if (command === "stashDrop") {
        fireEvent.click(await screen.findByRole("button", { name: "Drop" }));
      }

      await waitFor(() =>
        expect(commands[command]).toHaveBeenCalledWith("aaa"),
      );
    },
  );
});
