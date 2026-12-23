# ExtensionAPI Reference

::: warning Built-in extensions only
FlowForge only runs its built-in extensions for now: this is the API they use. See [trust levels](./trust-levels.md).
:::

Each extension receives its own `ExtensionAPI` instance when activated. All registrations are automatically namespaced with `ext:{extensionId}:` and tracked for atomic cleanup on deactivation.

Source: `src/framework/extension-system/ExtensionAPI.ts`

## API Method Classification

| Method | Sandbox Safety | Description |
|--------|---------------|-------------|
| `registerBlade(config)` | requires-trust | Register a blade type with React component |
| `registerCommand(config)` | requires-trust | Register a command palette entry |
| `contributeToolbar(config)` | requires-trust | Add a toolbar action |
| `contributeContextMenu(config)` | requires-trust | Add a context menu item |
| `contributeSidebarPanel(config)` | requires-trust | Add a sidebar panel section |
| `contributeStatusBar(config)` | requires-trust | Add a status bar widget |
| `onDidGit(operation, handler)` | sandbox-safe | Listen for post-operation git events |
| `onWillGit(operation, handler)` | sandbox-safe | Listen for pre-operation git events (can cancel) |
| `onDidNavigate(handler)` | sandbox-safe | Listen for blades being opened and closed |
| `events` | sandbox-safe | Send events to other extensions, and listen to theirs |
| `settings` | sandbox-safe | Values kept for this extension across restarts |
| `onDispose(disposable)` | sandbox-safe | Register cleanup callback |
| `registerMachine(config)` | requires-trust | Start an XState machine, stopped with the extension |
| `getMachineActor(id)`, `onMachineTransition(id, handler)` | requires-trust | Read and follow a registered machine |
| `cleanup()` | internal | Remove all registrations (called by host) |

Methods marked **requires-trust** accept React components, closures, or store references that cannot be serialized across a Worker boundary. Only `built-in` extensions can call these methods today; `user-trusted` ones are planned.

Methods marked **sandbox-safe** use serializable inputs/outputs and can be proxied to Worker-based sandboxed extensions via `postMessage`.

## Automatic Namespacing

All IDs are prefixed with `ext:{extensionId}:` automatically. For example, an extension with ID `github` registering a blade type `sign-in` produces the blade type `ext:github:sign-in`.

Built-in extensions that need to replace core blade types can set `coreOverride: true` in the blade config to skip namespacing.

## Blade Registration

```typescript
api.registerBlade({
  type: "my-view",           // becomes ext:{id}:my-view
  title: "My View",
  icon: MyIcon,              // optional: LucideIcon for the header and the strip
  component: MyComponent,    // React component
  singleton: true,           // optional: only one instance allowed
  lazy: true,                // optional: lazy-loaded
  wrapInPanel: true,         // optional: wrap in panel chrome
  showBack: true,            // optional: show the close button
  coreOverride: false,       // optional: skip namespace prefix
});
```

**Config interface:** `ExtensionBladeConfig`
**Sandbox safety:** requires-trust (accepts `ComponentType`)

## Commands

```typescript
api.registerCommand({
  id: "do-thing",            // becomes ext:{id}:do-thing
  title: "Do The Thing",
  category: "My Extension",  // defaults to extensionId
  action: () => { /* ... */ },
  icon: MyIcon,              // optional: LucideIcon
  enabled: () => true,       // optional: dynamic enable/disable
  shortcut: "mod+shift+t",   // optional: keyboard shortcut
});
```

**Config interface:** `ExtensionCommandConfig`
**Sandbox safety:** requires-trust (accepts action callback with closure access)

## Toolbar

```typescript
api.contributeToolbar({
  id: "my-button",           // becomes ext:{id}:my-button
  label: "My Button",
  icon: MyIcon,              // LucideIcon
  group: "views",            // "navigation" | "git-actions" | "views" | "app"
  priority: 50,              // sort order within group
  execute: () => { /* ... */ },
  when: () => true,          // optional: visibility condition
  isLoading: () => false,    // optional: shows a spinner, blocks the button
  status: () => ({           // optional: text shown beside the icon
    label: "Push 3",         // always shown when highlighted, else only in a wide window
    tooltip: "Push 3 commits to origin/main",
    highlight: true,         // something is waiting to be done
  }),
});
```

`when`, `isLoading` and `status` are read again on every change of the Git store: read the store in them, not a value captured earlier.

**Config interface:** `ExtensionToolbarConfig`
**Sandbox safety:** requires-trust (accepts React render functions and LucideIcon)

## Context Menu

```typescript
api.contributeContextMenu({
  id: "my-action",           // becomes ext:{id}:my-action
  label: "My Action",
  location: "branch-list",   // where the menu appears
  execute: (context) => { /* ... */ },
  when: (context) => true,   // optional: visibility condition
  priority: 50,              // optional: sort order
});
```

**Config interface:** `ExtensionContextMenuConfig`
**Sandbox safety:** requires-trust (accepts callback functions with closure access)

## Sidebar Panels

```typescript
api.contributeSidebarPanel({
  id: "my-panel",            // becomes ext:{id}:my-panel
  title: "My Panel",
  icon: MyIcon,              // LucideIcon
  component: MyPanelComponent,
  priority: 50,              // clamped to 1-69 (70-100 reserved for core)
  defaultOpen: false,        // optional
});
```

**Config interface:** `ExtensionSidebarPanelConfig`
**Sandbox safety:** requires-trust (accepts React ComponentType)

## Status Bar

```typescript
api.contributeStatusBar({
  id: "my-status",           // becomes ext:{id}:my-status
  alignment: "left",         // "left" or "right"
  priority: 50,              // clamped to 1-89 (90-100 reserved for core)
  renderCustom: () => <MyWidget />,
  when: () => true,          // optional: visibility condition
});
```

**Config interface:** `ExtensionStatusBarConfig`
**Sandbox safety:** requires-trust (accepts React render function)

## Git Hooks

```typescript
// Post-operation: fires after git operation completes
api.onDidGit("commit", (context) => {
  console.log("Committed:", context.commitMessage);
});

// Pre-operation: fires before, can cancel
api.onWillGit("commit", (context) => {
  if (!isValid(context)) {
    return { cancel: true, reason: "Validation failed" };
  }
});
```

**Supported operations:** `onDidGit` fires for `commit`, `push`, `pull`, `fetch`, `checkout`, `merge`, `merge-abort`, `branch-create`, and `branch-delete`. `onWillGit` currently fires only for `commit`.
**Sandbox safety:** sandbox-safe (serializable `GitHookContext` input/output)

## Navigation

```typescript
api.onDidNavigate(({ action, blade, stackDepth }) => {
  // action: "push" | "pop" | "replace" | "reset"
  // blade: the one on top now, { type, props }
});
```

Returns a function that stops listening. The extension stops listening by itself when it is deactivated.

**Sandbox safety:** sandbox-safe (serializable `BladeNavigationEvent`)

## Events and Settings

```typescript
api.events.emit("done", { count: 3 });          // sent as ext:{id}:done
api.events.on("ext:other:done", (payload) => { /* ... */ });

await api.settings.set("limit", 20);
const limit = await api.settings.get("limit", 10);  // 10 when unset
```

**Sandbox safety:** sandbox-safe (serializable payloads and values)

## State Machines

```typescript
const actor = api.registerMachine({
  id: "my-flow",             // becomes ext:{id}:my-flow
  machine: myMachine,        // XState machine, started at once
});
api.onMachineTransition("ext:{id}:my-flow", (snapshot) => { /* ... */ });
```

**Config interface:** `ExtensionMachineConfig`
**Sandbox safety:** requires-trust (accepts an XState machine)

## Lifecycle

### onDispose

Register cleanup callbacks that run when the extension is deactivated. Supports both function and `{ dispose }` object patterns. Disposables execute in reverse registration order (LIFO).

```typescript
const subscription = someStore.subscribe(handler);
api.onDispose(() => subscription.unsubscribe());
```

**Sandbox safety:** sandbox-safe

### cleanup()

Called internally by the ExtensionHost during deactivation or on activation failure. Removes all registrations in this order:

1. Blades
2. Commands
3. Toolbar actions
4. Context menu items
5. Sidebar panels
6. Status bar items
7. State machines
8. Event bus and navigation subscriptions
9. Git hook subscriptions
10. Disposables (reverse order / LIFO)

After cleanup, all tracking arrays are reset so the API instance can be reused on re-activation.
