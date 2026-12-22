import { create } from "zustand";
import { devtools } from "zustand/middleware";
import { isString, listOf } from "../stores/persistence/shape";
import { getStore } from "../stores/persistence/tauri";
import { toast } from "../stores/toast";
import { ExtensionAPI } from "./ExtensionAPI";
import type { ExtensionManifest } from "./manifest";
import type { BuiltInExtensionConfig, ExtensionInfo } from "./types";

// ---------------------------------------------------------------------------
// Dependency Injection
// ---------------------------------------------------------------------------

interface ExtensionHostDeps {
  /** Discover extensions on the filesystem and return their manifests. */
  discoverExtensions: (
    path: string,
  ) => Promise<
    | { status: "ok"; data: ExtensionManifest[] }
    | { status: "error"; error: string }
  >;
}

let hostDeps: ExtensionHostDeps | null = null;

/**
 * Configure the ExtensionHost with platform-specific dependencies.
 * Must be called before `discoverExtensions` is used.
 */
export function configureExtensionHost(deps: ExtensionHostDeps): void {
  hostDeps = deps;
}

function getHostDeps(): ExtensionHostDeps {
  if (!hostDeps) {
    throw new Error(
      "[ExtensionHost] Not configured. Call configureExtensionHost() before using the extension host.",
    );
  }
  return hostDeps;
}

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

/** Current extension API version. Extensions must declare this value. */
export const CURRENT_API_VERSION = "1";

/**
 * The content security policy only lets the app run its own scripts, so the
 * code of an extension found in a repository is never loaded.
 */
const NOT_RUN =
  "FlowForge only runs its built-in extensions: this one is installed but does nothing";

// ---------------------------------------------------------------------------
// Module-level Maps (NOT in the Zustand store -- hold JS references)
// ---------------------------------------------------------------------------

/** Per-extension API facade instances (created at activation) */
const extensionApis = new Map<string, ExtensionAPI>();

/** Loaded extension modules (for calling onDeactivate) */
const extensionModules = new Map<string, any>();

/** Built-in extension configs (survive deactivation for re-activation) */
const builtInConfigs = new Map<string, BuiltInExtensionConfig>();

// ---------------------------------------------------------------------------
// Store interface
// ---------------------------------------------------------------------------

interface ExtensionHostState {
  extensions: Map<string, ExtensionInfo>;
  isDiscovering: boolean;

  discoverExtensions: (repoPath: string) => Promise<void>;
  activateExtension: (id: string) => Promise<void>;
  deactivateExtension: (id: string) => Promise<void>;
  activateAll: () => Promise<void>;
  deactivateAll: () => Promise<void>;
  registerBuiltIn: (config: BuiltInExtensionConfig) => Promise<void>;
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/** Writes run one after the other: each one reads the list it updates. */
let pendingWrite: Promise<void> = Promise.resolve();

/** Remember whether the user disabled an extension. */
function persistDisabled(id: string, disabled: boolean): Promise<void> {
  pendingWrite = pendingWrite.then(async () => {
    try {
      // Edit the saved list rather than rebuilding it from the loaded
      // extensions: it also covers those of other repositories.
      const ids = new Set(await loadDisabledExtensions());
      if (disabled) ids.add(id);
      else ids.delete(id);
      const store = await getStore();
      await store.set("disabledExtensions", Array.from(ids));
      await store.save();
    } catch (e) {
      console.error("Failed to persist extension state:", e);
    }
  });
  return pendingWrite;
}

/** Number of the last discovery: an older one answering late is ignored. */
let latestDiscovery = 0;

/** Load disabled extension IDs from tauri-plugin-store */
async function loadDisabledExtensions(): Promise<string[]> {
  try {
    const store = await getStore();
    return listOf(await store.get("disabledExtensions"), isString);
  } catch {
    return [];
  }
}

/** Immutable Map update -- Zustand needs a new reference to trigger re-renders */
function updateExtension(
  get: () => ExtensionHostState,
  set: (
    partial: Partial<ExtensionHostState>,
    replace?: false,
    action?: string,
  ) => void,
  id: string,
  patch: Partial<ExtensionInfo>,
): void {
  const next = new Map(get().extensions);
  const existing = next.get(id);
  if (existing) {
    next.set(id, { ...existing, ...patch });
    set({ extensions: next }, false, `extension-host/update:${id}`);
  }
}

/** Run an active extension's onDeactivate and remove all it registered. */
async function unloadExtension(id: string): Promise<void> {
  try {
    await extensionModules.get(id)?.onDeactivate?.();
  } catch (e) {
    console.error(`Error during onDeactivate of extension "${id}":`, e);
  }
  extensionApis.get(id)?.cleanup();
  extensionApis.delete(id);
  extensionModules.delete(id);
}

// ---------------------------------------------------------------------------
// Store
// ---------------------------------------------------------------------------

export const useExtensionHost = create<ExtensionHostState>()(
  devtools(
    (set, get) => ({
      extensions: new Map<string, ExtensionInfo>(),
      isDiscovering: false,

      // -------------------------------------------------------------------
      // Discovery
      // -------------------------------------------------------------------

      discoverExtensions: async (repoPath: string) => {
        const discovery = ++latestDiscovery;
        set({ isDiscovering: true }, false, "extension-host/discover:start");
        // Those of the previous repository go, whatever the answer
        const builtIns = () =>
          new Map([...get().extensions].filter(([, ext]) => ext.builtIn));
        const fail = (reason: string) => {
          toast.error(`Extension discovery failed: ${reason}`);
          set(
            { extensions: builtIns(), isDiscovering: false },
            false,
            "extension-host/discover:error",
          );
        };

        const extensionsDir = `${repoPath}/.flowforge/extensions`;

        try {
          const result = await getHostDeps().discoverExtensions(extensionsDir);

          if (discovery !== latestDiscovery) return;
          if (result.status === "error") return fail(result.error);

          const manifests: ExtensionManifest[] = result.data;
          const next = builtIns();

          for (const manifest of manifests) {
            if (next.get(manifest.id)?.builtIn) {
              toast.warning(
                `Extension "${manifest.name}" is ignored: "${manifest.id}" is the id of a built-in extension`,
              );
            } else if (manifest.apiVersion !== CURRENT_API_VERSION) {
              // Incompatible API version -- reject immediately
              next.set(manifest.id, {
                id: manifest.id,
                name: manifest.name,
                version: manifest.version,
                status: "error",
                error: `Incompatible API version: expected ${CURRENT_API_VERSION}, got ${manifest.apiVersion}`,
                manifest,
                trustLevel: (manifest as any).trustLevel ?? "sandboxed",
              });
              toast.error(
                `Extension "${manifest.name}" requires API version ${manifest.apiVersion} (current: ${CURRENT_API_VERSION})`,
              );
            } else {
              next.set(manifest.id, {
                id: manifest.id,
                name: manifest.name,
                version: manifest.version,
                status: "error",
                error: NOT_RUN,
                manifest,
                trustLevel: (manifest as any).trustLevel ?? "sandboxed",
              });
            }
          }

          set(
            { extensions: next, isDiscovering: false },
            false,
            "extension-host/discover:done",
          );
        } catch (e) {
          if (discovery !== latestDiscovery) return;
          fail(e instanceof Error ? e.message : String(e));
        }
      },

      // -------------------------------------------------------------------
      // Activation
      // -------------------------------------------------------------------

      activateExtension: async (id: string) => {
        const ext = get().extensions.get(id);
        if (
          !ext ||
          (ext.status !== "discovered" &&
            ext.status !== "disabled" &&
            ext.status !== "deactivated")
        )
          return;

        const config = builtInConfigs.get(id);
        if (!config) return;
        updateExtension(get, set, id, { status: "activating" });
        const api = new ExtensionAPI(id);
        try {
          await config.activate(api);
          extensionApis.set(id, api);
          extensionModules.set(id, { onDeactivate: config.deactivate });
          updateExtension(get, set, id, {
            status: "active",
            error: undefined,
          });
          await persistDisabled(id, false);
        } catch (e) {
          api.cleanup();
          const errorMessage = e instanceof Error ? e.message : String(e);
          console.error(`Failed to activate extension "${id}":`, e);
          updateExtension(get, set, id, {
            status: "error",
            error: errorMessage,
          });
          toast.error(
            `Extension "${ext.name}" failed to activate: ${errorMessage}`,
          );
        }
      },

      // -------------------------------------------------------------------
      // Deactivation
      // -------------------------------------------------------------------

      deactivateExtension: async (id: string) => {
        if (get().extensions.get(id)?.status !== "active") return;
        await unloadExtension(id);
        updateExtension(get, set, id, { status: "disabled" });
        await persistDisabled(id, true);
      },

      // -------------------------------------------------------------------
      // Bulk operations
      // -------------------------------------------------------------------

      activateAll: async () => {
        const disabledIds = await loadDisabledExtensions();
        const disabledSet = new Set(disabledIds);
        const extensions = get().extensions;

        for (const [id, ext] of extensions) {
          if (ext.status === "discovered") {
            if (disabledSet.has(id)) {
              // Mark as disabled -- user intentionally disabled this extension
              updateExtension(get, set, id, { status: "disabled" });
            } else {
              await get().activateExtension(id);
            }
          }
        }
      },

      deactivateAll: async () => {
        const extensions = get().extensions;
        for (const [id, ext] of extensions) {
          if (ext.status === "active" && !ext.builtIn) {
            // Closing the repository, not a choice of the user to remember
            await unloadExtension(id);
            updateExtension(get, set, id, { status: "discovered" });
          }
        }
      },

      // -------------------------------------------------------------------
      // Built-in extension registration
      // -------------------------------------------------------------------

      registerBuiltIn: async (config) => {
        const { id, name, version, activate, deactivate } = config;

        // Store config so built-in extensions can be re-activated after deactivation
        builtInConfigs.set(id, config);

        // Create a synthetic manifest for tracking
        const manifest = {
          id,
          name,
          version,
          apiVersion: CURRENT_API_VERSION,
          main: "(built-in)",
          description: `Built-in extension: ${name}`,
          contributes: null,
          permissions: null,
        } as ExtensionManifest;

        // Not "discovered": activateAll() would pick it up and activate it twice
        const next = new Map(get().extensions);
        next.set(id, {
          id,
          name,
          version,
          status: "activating",
          manifest,
          builtIn: true,
          trustLevel: "built-in" as const,
        });
        set(
          { extensions: next },
          false,
          `extension-host/register-builtin:${id}`,
        );

        if ((await loadDisabledExtensions()).includes(id)) {
          updateExtension(get, set, id, { status: "disabled" });
          return;
        }

        // Now activate through the standard API facade
        const api = new ExtensionAPI(id);

        try {
          await activate(api);

          // Store references for deactivation
          extensionApis.set(id, api);
          // Store a synthetic module object with onDeactivate
          extensionModules.set(id, { onDeactivate: deactivate });

          updateExtension(get, set, id, {
            status: "active",
            error: undefined,
          });
        } catch (e) {
          api.cleanup();
          const errorMessage = e instanceof Error ? e.message : String(e);
          console.error(`Failed to activate built-in extension "${id}":`, e);
          updateExtension(get, set, id, {
            status: "error",
            error: errorMessage,
          });
          toast.error(
            `Built-in extension "${name}" failed to activate: ${errorMessage}`,
          );
        }
      },
    }),
    { name: "extension-host", enabled: import.meta.env.DEV },
  ),
);
