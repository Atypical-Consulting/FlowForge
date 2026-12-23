# Blade Navigation

FlowForge uses a **blade-based navigation model** to organize its interface. Each blade is a focused panel that slides in from the right, forming a stack of contextual views.

## What Is a Blade?

A blade is a self-contained panel that occupies the main content area. Blades stack on top of each other: when you open a new blade it pushes onto the stack, and when you close it the previous blade is revealed.

```
┌──────────┬──────────┬──────────┐
│          │          │          │
│  Blade 1 │  Blade 2 │  Blade 3 │
│  (root)  │          │ (active) │
│          │          │          │
└──────────┴──────────┴──────────┘
              ← stack grows →
```

The active blade is always the rightmost panel, and it gets the most room. The blade it was opened from stays beside it while the window is wide enough, and the older ones collapse to narrow strips on the left with their icon and title: together they show how you got there. Click a strip to return to it.

A blade that stays open keeps its scroll position, its search and its selection, and marks the item whose details are open. Choose another item there and its details replace the blade on the right.

## Working with Blades

Every blade has the same header: what it shows on the left, and on the right **Expand** and **Close**.

- **Expand** gives the blade the whole window; use it again, or press **Escape**, to go back. A double-click on the header does the same.
- **Close** (**Escape**) returns to the previous blade, on the item you opened it from.
- Drag the line between two blades to resize them, or focus it and use the arrow keys. FlowForge remembers the width for each kind of blade; double-click the line for the automatic width.
- **Alt+Left** and **Alt+Right** move between the blades and the strips.

## Navigation Actions

FlowForge's navigation state machine supports four actions:

| Action | Effect |
|--------|--------|
| **Push** | Open a blade next to the one it comes from, in place of what was open there. |
| **Pop** | Close the active blade and return to the previous one. |
| **Replace** | Swap the active blade for a different one without changing stack depth. |
| **Reset** | Clear the entire stack and start fresh with a single blade. |

These actions are managed by an XState state machine that ensures transitions are predictable and testable.

## Unsaved Changes Protection

If a blade contains a form with unsaved changes, FlowForge prevents accidental navigation away. Closing a dirty blade, or opening another one in its place, triggers a confirmation dialog, giving you the option to discard changes or stay on the current blade.

## Motion

A new blade slides in briefly from the right. Closing and replacing are immediate, and nothing slides when the system asks for reduced motion.

## Singleton Blades

Some blades are **singletons** — only one instance can exist in the stack at a time. Opening one that is already in the stack returns to it. The tools opened from a menu, the sidebar or the command palette work this way, one at a time: the next tool takes the place of the previous one and leaves what you were reading open beneath it. Examples include:

- **Settings** — global application preferences.
- **Pull Requests**, **Insights** and **Changelog**.

## Process Switching

FlowForge defines top-level **processes** that each own a blade stack. The two primary processes are:

- **Changes** — for everyday commit workflows (changes, staging, commit messages).
- **History** — for the commits, beside the graph of their branches.

Switching between processes replaces the entire blade stack with the target process's root blade.

## How It Connects

The blade model underpins every panel you interact with in FlowForge. Understanding the stack metaphor helps you navigate efficiently — close a blade or press **Escape** to pop, and click deeper into detail views to push.

See [Repository Initialization](/features/init-repo) and [Staging & Commits](/features/staging) for examples of blades in action.
