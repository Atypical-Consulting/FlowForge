import { useState } from "react";
import { commands } from "@/bindings";
import { act, fireEvent, render, screen } from "../../../test-utils";
import { InstallExtensionDialog } from "../components/InstallExtensionDialog";

const onInstalled = vi.fn();

function Harness() {
  const [open, setOpen] = useState(true);
  return (
    <>
      <button type="button" onClick={() => setOpen(true)}>
        reopen
      </button>
      <InstallExtensionDialog
        open={open}
        onOpenChange={setOpen}
        onInstalled={onInstalled}
        extensionsDir="/repo/.flowforge/extensions"
      />
    </>
  );
}

const manifest = {
  status: "ok",
  data: { manifestJson: '{"name":"Demo"}', tempPath: "/tmp/demo" },
} as const;

const fetchManifest = () => {
  fireEvent.change(screen.getByLabelText("Git Repository URL"), {
    target: { value: "https://example.com/demo" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Fetch Manifest" }));
};

const closeWithEscape = () => fireEvent.keyDown(document, { key: "Escape" });

it("reports the installation however the dialog is closed", async () => {
  vi.spyOn(commands, "extensionFetchManifest").mockResolvedValue(manifest);
  vi.spyOn(commands, "extensionInstall").mockResolvedValue({
    status: "ok",
    data: null,
  });
  render(<Harness />);
  fetchManifest();
  fireEvent.click(await screen.findByRole("button", { name: /Install/ }));
  await screen.findByText("Demo installed");
  closeWithEscape();
  expect(onInstalled).toHaveBeenCalledOnce();
});

it("forgets an extension whose download was abandoned", async () => {
  let finish = (_: typeof manifest) => {};
  vi.spyOn(commands, "extensionFetchManifest").mockReturnValue(
    new Promise((resolve) => {
      finish = resolve;
    }),
  );
  const cancel = vi
    .spyOn(commands, "extensionCancelInstall")
    .mockResolvedValue({ status: "ok", data: null });
  render(<Harness />);
  fetchManifest();
  closeWithEscape();
  await act(async () => finish(manifest));
  expect(cancel).toHaveBeenCalledWith("/tmp/demo");
  fireEvent.click(screen.getByText("reopen"));
  expect(screen.getByLabelText("Git Repository URL")).toHaveValue("");
});

it("keeps the address to correct after a failure", async () => {
  vi.spyOn(commands, "extensionFetchManifest").mockResolvedValue({
    status: "error",
    error: "not found",
  });
  render(<Harness />);
  fetchManifest();
  fireEvent.click(await screen.findByRole("button", { name: "Try Again" }));
  expect(screen.getByLabelText("Git Repository URL")).toHaveValue(
    "https://example.com/demo",
  );
});

it("explains a manifest it cannot read, and removes the download", async () => {
  vi.spyOn(commands, "extensionFetchManifest").mockResolvedValue({
    status: "ok",
    data: { manifestJson: "{ not json", tempPath: "/tmp/broken" },
  });
  const cancel = vi
    .spyOn(commands, "extensionCancelInstall")
    .mockResolvedValue({ status: "ok", data: null });
  render(<Harness />);
  fetchManifest();
  expect(await screen.findByText(/cannot be read/)).toBeInTheDocument();
  expect(cancel).toHaveBeenCalledWith("/tmp/broken");
});
