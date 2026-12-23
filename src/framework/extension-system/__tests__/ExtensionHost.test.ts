import { getStore } from "@/framework/stores/persistence/tauri";
import { useToastStore } from "@/framework/stores/toast";
import { configureExtensionHost, useExtensionHost } from "../ExtensionHost";
import type { ExtensionManifest } from "../manifest";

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

describe("extensions found in a repository", () => {
  const found = (id: string) =>
    configureExtensionHost({
      discoverExtensions: async () => ({
        status: "ok",
        data: [
          {
            id,
            name: "Found",
            version: "1.0.0",
            apiVersion: "1",
            main: "a.js",
          },
        ] as ExtensionManifest[],
      }),
    });

  it("says that they do not run, without an error at each opening", async () => {
    useToastStore.setState({ toasts: [] });
    found("found");
    await host().discoverExtensions("/repo");
    await host().activateAll();
    expect(host().extensions.get("found")?.error).toMatch(/built-in/);
    expect(useToastStore.getState().toasts).toEqual([]);
  });

  it("forgets those of the previous repository, even when it answers late", async () => {
    const answers: ((id: string) => void)[] = [];
    configureExtensionHost({
      discoverExtensions: () =>
        new Promise((resolve) => {
          answers.push((id) =>
            resolve({
              status: "ok",
              data: [
                { id, name: id, version: "1", apiVersion: "1", main: "a.js" },
              ] as ExtensionManifest[],
            }),
          );
        }),
    });
    const first = host().discoverExtensions("/one");
    const second = host().discoverExtensions("/two");
    answers[1]("two");
    await second;
    answers[0]("one");
    await first;
    expect(status("two")).toBeDefined();
    expect(status("one")).toBeUndefined();

    configureExtensionHost({
      discoverExtensions: () => Promise.reject(new Error("no access")),
    });
    useToastStore.setState({ toasts: [] });
    await host().discoverExtensions("/three");
    expect(status("two")).toBeUndefined();
    expect(useToastStore.getState().toasts[0]?.message).toContain("no access");
    expect(host().isDiscovering).toBe(false);
  });

  it("does not let one take the place of a built-in extension", async () => {
    await host().registerBuiltIn(builtIn("tags"));
    found("tags");
    await host().discoverExtensions("/repo");
    expect(host().extensions.get("tags")).toMatchObject({
      name: "tags",
      builtIn: true,
      status: "active",
    });
  });
});
