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
});
