import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { commands } from "@/bindings";
import { GitSettings } from "../GitSettings";

const mockStoreData = vi.hoisted(() => new Map<string, unknown>());
vi.mock("@/framework/stores/persistence/tauri", () => ({
  getStore: async () => ({
    get: async (key: string) => mockStoreData.get(key),
    set: async (key: string, value: unknown) => mockStoreData.set(key, value),
    save: async () => {},
  }),
}));

vi.mock("@/bindings", () => ({
  commands: {
    getGitGlobalConfig: vi.fn(async () => ({
      status: "ok",
      data: { userName: "Jane", userEmail: null, defaultBranch: null },
    })),
    setGitGlobalConfig: vi.fn(async () => ({ status: "ok", data: null })),
  },
}));

describe("GitSettings", () => {
  it("saves what was just typed when the page is left", async () => {
    const { unmount } = render(<GitSettings />);
    const name = screen.getByLabelText("User name");
    await waitFor(() => expect(name).toHaveValue("Jane"));
    fireEvent.change(name, { target: { value: "Jane Doe" } });
    unmount();
    expect(commands.setGitGlobalConfig).toHaveBeenCalledExactlyOnceWith(
      "user.name",
      "Jane Doe",
    );
  });

  it("says why the configuration cannot be read", async () => {
    vi.mocked(commands.getGitGlobalConfig).mockResolvedValueOnce({
      status: "error",
      error: { type: "OperationFailed", message: "bad line 3" },
    });
    render(<GitSettings />);
    expect(await screen.findByText(/bad line 3/)).toBeInTheDocument();
  });

  it("lets the auto-fetch interval be cleared and retyped", () => {
    render(<GitSettings />);
    fireEvent.click(screen.getByLabelText("Enable auto-fetch"));
    const minutes = screen.getByRole("spinbutton");
    fireEvent.change(minutes, { target: { value: "" } });
    expect(minutes).toHaveValue(null);
    fireEvent.change(minutes, { target: { value: "30" } });
    fireEvent.change(minutes, { target: { value: "300" } });
    fireEvent.blur(minutes);
    expect(minutes).toHaveValue(30);
  });
});
