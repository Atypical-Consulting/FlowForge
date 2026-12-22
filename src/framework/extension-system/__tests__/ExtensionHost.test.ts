import { getStore } from "@/framework/stores/persistence/tauri";
import { useExtensionHost } from "../ExtensionHost";

const saved = vi.hoisted(() => new Map<string, unknown>());
vi.mock("@/framework/stores/persistence/tauri", () => {
  const store = {
    get: async (key: string) => saved.get(key),
    set: async (key: string, value: unknown) => void saved.set(key, value),
    save: async () => {},
  };
  return { getStore: async () => store };
});

const host = () => useExtensionHost.getState();
const status = (id: string) => host().extensions.get(id)?.status;
const builtIn = (id: string, activate = vi.fn(async () => {})) => ({
  id,
  name: id,
  version: "1.0.0",
  activate,
});

beforeEach(() => saved.clear());

describe("disabled extensions", () => {
  it("keeps a built-in extension disabled after a restart", async () => {
    await host().registerBuiltIn(builtIn("tags"));
    await host().deactivateExtension("tags");

    // Restart: the map starts empty, the settings file stays.
    useExtensionHost.setState({ extensions: new Map() });
    const activate = vi.fn(async () => {});
    await host().registerBuiltIn(builtIn("tags", activate));

    expect(status("tags")).toBe("disabled");
    expect(activate).not.toHaveBeenCalled();

    await host().activateExtension("tags");
    expect(status("tags")).toBe("active");
    expect(await (await getStore()).get("disabledExtensions")).toEqual([]);
  });

  it("does not forget the extensions disabled in another repository", async () => {
    saved.set("disabledExtensions", ["from-another-repo"]);
    await host().registerBuiltIn(builtIn("tags"));
    await host().deactivateExtension("tags");
    expect(saved.get("disabledExtensions")).toEqual([
      "from-another-repo",
      "tags",
    ]);
  });
});

it("does not disable a repository's extensions when the repository closes", async () => {
  await host().registerBuiltIn(builtIn("linter"));
  // Same lifecycle as an extension found in the repository
  const info = host().extensions.get("linter");
  if (!info) throw new Error("not registered");
  useExtensionHost.setState({
    extensions: new Map([["linter", { ...info, builtIn: false }]]),
  });

  await host().deactivateAll();

  expect(status("linter")).toBe("discovered");
  expect(saved.get("disabledExtensions") ?? []).toEqual([]);
});
