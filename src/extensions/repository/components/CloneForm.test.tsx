import { open } from "@tauri-apps/plugin-dialog";
import { fireEvent, render, screen } from "../../../core/test-utils/render";

const mockCommands = vi.hoisted(() => ({
  cloneRepository: vi.fn(),
  openRepository: vi.fn(),
}));

vi.mock("../../../bindings", () => ({ commands: mockCommands }));
vi.mock("@tauri-apps/api/path", () => ({
  homeDir: vi.fn().mockResolvedValue("/home/me"),
}));

import { CloneForm } from "./CloneForm";

const typeUrl = (url: string) =>
  fireEvent.change(screen.getByLabelText("Repository URL"), {
    target: { value: url },
  });

describe("CloneForm", () => {
  beforeEach(() => vi.clearAllMocks());

  it("proposes a real folder in the home directory", async () => {
    render(<CloneForm />);
    typeUrl("https://example.test/team/app.git");

    expect(
      await screen.findByDisplayValue("/home/me/repo/app"),
    ).toBeInTheDocument();
  });
});
