import { beforeEach, describe, expect, it, vi } from "vitest";
import { createActor } from "xstate";
import { registerBlade, unregisterBlade } from "../bladeRegistry";
import { rootBladeForWorkflow } from "./actions";
import { navigationMachine } from "./navigationMachine";
import { clearWorkflows, registerWorkflow } from "./workflowRegistry";

function createTestActor() {
  const actor = createActor(navigationMachine);
  actor.start();
  return actor;
}

type Actor = ReturnType<typeof createTestActor>;

function openDiff(actor: Actor, filePath: string, from?: string) {
  actor.send({
    type: "PUSH_BLADE",
    bladeType: "diff",
    title: filePath,
    props: { source: { mode: "staging", filePath, staged: false } },
    from,
  });
}

describe("navigationMachine", () => {
  // Register test workflows and singleton blade types
  beforeEach(() => {
    clearWorkflows();

    // Register domain workflows for testing
    registerWorkflow({
      id: "staging",
      label: "Staging",
      rootBlade: {
        type: "staging-changes",
        title: "Changes",
        props: {} as Record<string, never>,
      },
    });
    registerWorkflow({
      id: "topology",
      label: "Topology",
      rootBlade: {
        type: "topology-graph",
        title: "Topology",
        props: {} as Record<string, never>,
      },
      fallbackBlade: {
        type: "commit-list-fallback",
        title: "History",
        props: {} as Record<string, never>,
      },
    });

    const singletonTypes = [
      "settings",
      "changelog",
      "gitflow-cheatsheet",
      "conventional-commit",
      "repo-browser",
    ];
    for (const type of singletonTypes) {
      registerBlade({
        type,
        defaultTitle: type,
        component: () => null,
        singleton: true,
      } as any);
    }
    // Register topology-graph so rootBladeForWorkflow finds it in the blade registry
    registerBlade({
      type: "topology-graph",
      defaultTitle: "Topology",
      component: () => null,
    } as any);
    return () => {
      for (const type of singletonTypes) {
        unregisterBlade(type);
      }
      unregisterBlade("topology-graph");
    };
  });

  // --- Basic State ---

  it("1. starts in navigating with staging root blade", () => {
    const actor = createTestActor();
    const snap = actor.getSnapshot();

    expect(snap.value).toBe("navigating");
    expect(snap.context.activeWorkflow).toBe("staging");
    expect(snap.context.bladeStack).toHaveLength(1);
    expect(snap.context.bladeStack[0].type).toBe("staging-changes");
    expect(snap.context.bladeStack[0].id).toBe("root");
    expect(snap.context.lastAction).toBe("init");
    expect(snap.context.dirtyBladeIds).toEqual({});
    expect(snap.context.pendingEvent).toBeNull();

    actor.stop();
  });

  // --- Push ---

  it("2. PUSH_BLADE adds blade and sets lastAction='push'", () => {
    const actor = createTestActor();

    actor.send({
      type: "PUSH_BLADE",
      bladeType: "commit-details",
      title: "Commit abc",
      props: { oid: "abc123" },
    });

    const snap = actor.getSnapshot();
    expect(snap.context.bladeStack).toHaveLength(2);
    expect(snap.context.bladeStack[1].type).toBe("commit-details");
    expect(snap.context.bladeStack[1].title).toBe("Commit abc");
    expect(snap.context.bladeStack[1].props).toEqual({ oid: "abc123" });
    expect(snap.context.bladeStack[1].id).not.toBe("root");
    expect(snap.context.lastAction).toBe("push");

    actor.stop();
  });

  // --- Pop ---

  it("3. POP_BLADE removes top blade when stack > 1 and sets lastAction='pop'", () => {
    const actor = createTestActor();

    actor.send({
      type: "PUSH_BLADE",
      bladeType: "settings",
      title: "Settings",
      props: {} as Record<string, never>,
    });
    actor.send({ type: "POP_BLADE" });

    const snap = actor.getSnapshot();
    expect(snap.context.bladeStack).toHaveLength(1);
    expect(snap.context.lastAction).toBe("pop");

    actor.stop();
  });

  it("4. POP_BLADE is no-op when only root blade exists", () => {
    const actor = createTestActor();
    actor.send({ type: "POP_BLADE" });

    expect(actor.getSnapshot().context.bladeStack).toHaveLength(1);
    expect(actor.getSnapshot().context.lastAction).toBe("init"); // unchanged

    actor.stop();
  });

  // --- Pop to index ---

  it("5. POP_TO_INDEX slices stack to given index", () => {
    const actor = createTestActor();

    actor.send({
      type: "PUSH_BLADE",
      bladeType: "settings",
      title: "Settings",
      props: {} as Record<string, never>,
    });
    actor.send({
      type: "PUSH_BLADE",
      bladeType: "changelog",
      title: "Changelog",
      props: {} as Record<string, never>,
    });
    actor.send({ type: "POP_TO_INDEX", index: 0 });

    const snap = actor.getSnapshot();
    expect(snap.context.bladeStack).toHaveLength(1);
    expect(snap.context.bladeStack[0].type).toBe("staging-changes");
    expect(snap.context.lastAction).toBe("pop");

    actor.stop();
  });

  // --- Replace ---

  it("6. REPLACE_BLADE swaps top blade and sets lastAction='replace'", () => {
    const actor = createTestActor();

    actor.send({
      type: "PUSH_BLADE",
      bladeType: "settings",
      title: "Settings",
      props: {} as Record<string, never>,
    });
    actor.send({
      type: "REPLACE_BLADE",
      bladeType: "changelog",
      title: "Changelog",
      props: {} as Record<string, never>,
    });

    const snap = actor.getSnapshot();
    expect(snap.context.bladeStack).toHaveLength(2);
    expect(snap.context.bladeStack[1].type).toBe("changelog");
    expect(snap.context.lastAction).toBe("replace");

    actor.stop();
  });

  // --- Reset ---

  it("7. RESET_STACK returns to single root blade", () => {
    const actor = createTestActor();

    actor.send({
      type: "PUSH_BLADE",
      bladeType: "settings",
      title: "Settings",
      props: {} as Record<string, never>,
    });
    actor.send({
      type: "PUSH_BLADE",
      bladeType: "changelog",
      title: "Changelog",
      props: {} as Record<string, never>,
    });
    actor.send({ type: "RESET_STACK" });

    const snap = actor.getSnapshot();
    expect(snap.context.bladeStack).toHaveLength(1);
    expect(snap.context.bladeStack[0].type).toBe("staging-changes");
    expect(snap.context.lastAction).toBe("reset");

    actor.stop();
  });

  // --- Switch process ---

  it("8. SWITCH_WORKFLOW changes process and resets to new root", () => {
    const actor = createTestActor();

    actor.send({
      type: "PUSH_BLADE",
      bladeType: "commit-details",
      title: "Commit",
      props: { oid: "abc" },
    });
    actor.send({ type: "SWITCH_WORKFLOW", workflow: "topology" });

    const snap = actor.getSnapshot();
    expect(snap.context.activeWorkflow).toBe("topology");
    expect(snap.context.bladeStack).toHaveLength(1);
    expect(snap.context.bladeStack[0].type).toBe("topology-graph");
    expect(snap.context.lastAction).toBe("reset");

    actor.stop();
  });

  // --- Singleton guard ---

  it("9. Singleton guard blocks duplicate settings push", () => {
    const actor = createTestActor();

    actor.send({
      type: "PUSH_BLADE",
      bladeType: "settings",
      title: "Settings",
      props: {} as Record<string, never>,
    });
    actor.send({
      type: "PUSH_BLADE",
      bladeType: "settings",
      title: "Settings",
      props: {} as Record<string, never>,
    });

    expect(actor.getSnapshot().context.bladeStack).toHaveLength(2); // not 3

    actor.stop();
  });

  it("10. Singleton guard allows non-singleton duplicates", () => {
    const actor = createTestActor();

    actor.send({
      type: "PUSH_BLADE",
      bladeType: "diff",
      title: "Diff 1",
      props: { source: { mode: "staging", filePath: "a.ts", staged: false } },
    });
    actor.send({
      type: "PUSH_BLADE",
      bladeType: "diff",
      title: "Diff 2",
      props: { source: { mode: "staging", filePath: "b.ts", staged: false } },
    });

    expect(actor.getSnapshot().context.bladeStack).toHaveLength(3);

    actor.stop();
  });

  // --- Max stack depth ---

  it("11. Max stack depth guard blocks push at limit", () => {
    const actor = createTestActor();

    // Default maxStackDepth is 8, already have 1 root blade
    for (let i = 0; i < 10; i++) {
      actor.send({
        type: "PUSH_BLADE",
        bladeType: "diff",
        title: `Diff ${i}`,
        props: {
          source: { mode: "staging", filePath: `file${i}.ts`, staged: false },
        },
      });
    }

    expect(actor.getSnapshot().context.bladeStack.length).toBeLessThanOrEqual(
      8,
    );

    actor.stop();
  });

  // --- Dirty state ---

  it("12. MARK_DIRTY adds blade ID to dirtyBladeIds", () => {
    const actor = createTestActor();

    actor.send({
      type: "PUSH_BLADE",
      bladeType: "diff",
      title: "Diff",
      props: { source: { mode: "staging", filePath: "a.ts", staged: false } },
    });
    const bladeId = actor.getSnapshot().context.bladeStack[1].id;

    actor.send({ type: "MARK_DIRTY", bladeId });

    expect(actor.getSnapshot().context.dirtyBladeIds[bladeId]).toBe(true);

    actor.stop();
  });

  it("13. MARK_CLEAN removes blade ID from dirtyBladeIds", () => {
    const actor = createTestActor();

    actor.send({
      type: "PUSH_BLADE",
      bladeType: "diff",
      title: "Diff",
      props: { source: { mode: "staging", filePath: "a.ts", staged: false } },
    });
    const bladeId = actor.getSnapshot().context.bladeStack[1].id;

    actor.send({ type: "MARK_DIRTY", bladeId });
    actor.send({ type: "MARK_CLEAN", bladeId });

    expect(actor.getSnapshot().context.dirtyBladeIds[bladeId]).toBeUndefined();

    actor.stop();
  });

  // --- Dirty-form guard flow ---

  it("14. POP_BLADE on dirty top blade enters confirmingDiscard with pendingEvent", () => {
    const actor = createTestActor();

    actor.send({
      type: "PUSH_BLADE",
      bladeType: "diff",
      title: "Diff",
      props: { source: { mode: "staging", filePath: "a.ts", staged: false } },
    });
    const bladeId = actor.getSnapshot().context.bladeStack[1].id;

    actor.send({ type: "MARK_DIRTY", bladeId });
    actor.send({ type: "POP_BLADE" });

    const snap = actor.getSnapshot();
    expect(snap.value).toBe("confirmingDiscard");
    expect(snap.context.pendingEvent).toEqual({ type: "POP_BLADE" });
    // Stack unchanged
    expect(snap.context.bladeStack).toHaveLength(2);

    actor.stop();
  });

  it("15. CONFIRM_DISCARD from confirmingDiscard pops blade and returns to navigating", () => {
    const actor = createTestActor();

    actor.send({
      type: "PUSH_BLADE",
      bladeType: "diff",
      title: "Diff",
      props: { source: { mode: "staging", filePath: "a.ts", staged: false } },
    });
    const bladeId = actor.getSnapshot().context.bladeStack[1].id;

    actor.send({ type: "MARK_DIRTY", bladeId });
    actor.send({ type: "POP_BLADE" });
    actor.send({ type: "CONFIRM_DISCARD" });

    const snap = actor.getSnapshot();
    expect(snap.value).toBe("navigating");
    expect(snap.context.bladeStack).toHaveLength(1);
    expect(snap.context.pendingEvent).toBeNull();
    expect(Object.keys(snap.context.dirtyBladeIds)).toHaveLength(0);

    actor.stop();
  });

  it("16. CANCEL_DISCARD returns to navigating with no stack change", () => {
    const actor = createTestActor();

    actor.send({
      type: "PUSH_BLADE",
      bladeType: "diff",
      title: "Diff",
      props: { source: { mode: "staging", filePath: "a.ts", staged: false } },
    });
    const bladeId = actor.getSnapshot().context.bladeStack[1].id;

    actor.send({ type: "MARK_DIRTY", bladeId });
    actor.send({ type: "POP_BLADE" });
    actor.send({ type: "CANCEL_DISCARD" });

    const snap = actor.getSnapshot();
    expect(snap.value).toBe("navigating");
    expect(snap.context.bladeStack).toHaveLength(2);
    expect(snap.context.pendingEvent).toBeNull();
    // Dirty state preserved — user chose to stay
    expect(snap.context.dirtyBladeIds[bladeId]).toBe(true);

    actor.stop();
  });

  it("17. SWITCH_WORKFLOW with dirty blades enters confirmingDiscard", () => {
    const actor = createTestActor();

    actor.send({
      type: "PUSH_BLADE",
      bladeType: "diff",
      title: "Diff",
      props: { source: { mode: "staging", filePath: "a.ts", staged: false } },
    });
    const bladeId = actor.getSnapshot().context.bladeStack[1].id;

    actor.send({ type: "MARK_DIRTY", bladeId });
    actor.send({ type: "SWITCH_WORKFLOW", workflow: "topology" });

    const snap = actor.getSnapshot();
    expect(snap.value).toBe("confirmingDiscard");
    expect(snap.context.pendingEvent).toEqual({
      type: "SWITCH_WORKFLOW",
      workflow: "topology",
    });
    // Still on staging
    expect(snap.context.activeWorkflow).toBe("staging");

    actor.stop();
  });

  it("18. RESET_STACK with dirty blades enters confirmingDiscard", () => {
    const actor = createTestActor();

    actor.send({
      type: "PUSH_BLADE",
      bladeType: "diff",
      title: "Diff",
      props: { source: { mode: "staging", filePath: "a.ts", staged: false } },
    });
    const bladeId = actor.getSnapshot().context.bladeStack[1].id;

    actor.send({ type: "MARK_DIRTY", bladeId });
    actor.send({ type: "RESET_STACK" });

    const snap = actor.getSnapshot();
    expect(snap.value).toBe("confirmingDiscard");
    expect(snap.context.pendingEvent).toEqual({ type: "RESET_STACK" });
    expect(snap.context.bladeStack).toHaveLength(2); // unchanged

    actor.stop();
  });

  it("19. PUSH_BLADE does NOT trigger confirmingDiscard (pushing doesn't discard)", () => {
    const actor = createTestActor();

    actor.send({
      type: "PUSH_BLADE",
      bladeType: "diff",
      title: "Diff",
      props: { source: { mode: "staging", filePath: "a.ts", staged: false } },
    });
    const bladeId = actor.getSnapshot().context.bladeStack[1].id;

    actor.send({ type: "MARK_DIRTY", bladeId });
    actor.send({
      type: "PUSH_BLADE",
      bladeType: "settings",
      title: "Settings",
      props: {} as Record<string, never>,
    });

    const snap = actor.getSnapshot();
    expect(snap.value).toBe("navigating");
    expect(snap.context.bladeStack).toHaveLength(3);

    actor.stop();
  });

  it("20. Popped blade IDs are removed from dirtyBladeIds", () => {
    const actor = createTestActor();

    actor.send({
      type: "PUSH_BLADE",
      bladeType: "diff",
      title: "Diff",
      props: { source: { mode: "staging", filePath: "a.ts", staged: false } },
    });
    const bladeId = actor.getSnapshot().context.bladeStack[1].id;

    actor.send({ type: "MARK_DIRTY", bladeId });
    // Pop without dirty guard (mark clean first)
    actor.send({ type: "MARK_CLEAN", bladeId });
    actor.send({ type: "POP_BLADE" });

    // The dirty entry should be removed
    expect(actor.getSnapshot().context.dirtyBladeIds[bladeId]).toBeUndefined();

    actor.stop();
  });

  it("21. machine.provide() can override guards for testing", () => {
    const actor = createActor(
      navigationMachine.provide({ guards: { exceedsMaxDepth: () => true } }),
    );
    actor.start();
    openDiff(actor, "a.ts");
    expect(actor.getSnapshot().context.bladeStack).toHaveLength(1);
    actor.stop();
  });

  // --- Blades open next to the blade they come from ---

  describe("opening from a blade", () => {
    const stack = (actor: Actor) =>
      actor.getSnapshot().context.bladeStack.map((b) => b.title);
    const idAt = (actor: Actor, index: number) =>
      actor.getSnapshot().context.bladeStack[index].id;

    it("replaces what was opened from there before", () => {
      const actor = createTestActor();
      openDiff(actor, "a.ts", "root");
      openDiff(actor, "a.ts/child");
      openDiff(actor, "b.ts", "root");
      expect(stack(actor)).toEqual(["Changes", "b.ts"]);
      expect(actor.getSnapshot().context.lastAction).toBe("replace");
      actor.stop();
    });

    it("keeps the blade that already shows the same thing", () => {
      const actor = createTestActor();
      openDiff(actor, "a.ts", "root");
      const id = idAt(actor, 1);
      openDiff(actor, "a.ts", "root");
      expect(idAt(actor, 1)).toBe(id);
      openDiff(actor, "child");
      openDiff(actor, "a.ts", "root");
      expect(stack(actor)).toEqual(["Changes", "a.ts"]);
      expect(idAt(actor, 1)).toBe(id);
      actor.stop();
    });

    it("asks before closing a blade with unsaved changes", () => {
      const actor = createTestActor();
      openDiff(actor, "a.ts", "root");
      const id = idAt(actor, 1);
      actor.send({ type: "MARK_DIRTY", bladeId: id });
      openDiff(actor, "b.ts", "root");
      expect(actor.getSnapshot().value).toBe("confirmingDiscard");
      expect(idAt(actor, 1)).toBe(id);

      actor.send({ type: "CANCEL_DISCARD" });
      expect(stack(actor)).toEqual(["Changes", "a.ts"]);

      openDiff(actor, "b.ts", "root");
      actor.send({ type: "CONFIRM_DISCARD" });
      expect(stack(actor)).toEqual(["Changes", "b.ts"]);
      expect(actor.getSnapshot().context.dirtyBladeIds).toEqual({});
      actor.stop();
    });

    it("keeps guarding the unsaved blades that stay open", () => {
      const actor = createTestActor();
      openDiff(actor, "form");
      openDiff(actor, "other form");
      const [form, other] = [idAt(actor, 1), idAt(actor, 2)];
      actor.send({ type: "MARK_DIRTY", bladeId: form });
      actor.send({ type: "MARK_DIRTY", bladeId: other });
      actor.send({ type: "POP_BLADE" });
      actor.send({ type: "CONFIRM_DISCARD" });
      expect(actor.getSnapshot().context.dirtyBladeIds).toEqual({
        [form]: true,
      });
      actor.stop();
    });

    it("replaces the given blade, and closes what followed it", () => {
      const actor = createTestActor();
      openDiff(actor, "folder");
      const folder = idAt(actor, 1);
      openDiff(actor, "file");
      actor.send({
        type: "REPLACE_BLADE",
        bladeType: "diff",
        title: "subfolder",
        props: {},
        from: folder,
      });
      expect(stack(actor)).toEqual(["Changes", "subfolder"]);
      actor.stop();
    });
  });

  // --- Additional dirty-form scenarios ---

  it("CONFIRM_DISCARD after SWITCH_WORKFLOW performs the switch", () => {
    const actor = createTestActor();

    actor.send({
      type: "PUSH_BLADE",
      bladeType: "diff",
      title: "Diff",
      props: { source: { mode: "staging", filePath: "a.ts", staged: false } },
    });
    const bladeId = actor.getSnapshot().context.bladeStack[1].id;

    actor.send({ type: "MARK_DIRTY", bladeId });
    actor.send({ type: "SWITCH_WORKFLOW", workflow: "topology" });
    actor.send({ type: "CONFIRM_DISCARD" });

    const snap = actor.getSnapshot();
    expect(snap.value).toBe("navigating");
    expect(snap.context.activeWorkflow).toBe("topology");
    expect(snap.context.bladeStack).toHaveLength(1);
    expect(snap.context.bladeStack[0].type).toBe("topology-graph");

    actor.stop();
  });

  it("CONFIRM_DISCARD after RESET_STACK performs the reset", () => {
    const actor = createTestActor();

    actor.send({
      type: "PUSH_BLADE",
      bladeType: "diff",
      title: "Diff",
      props: { source: { mode: "staging", filePath: "a.ts", staged: false } },
    });
    const bladeId = actor.getSnapshot().context.bladeStack[1].id;

    actor.send({ type: "MARK_DIRTY", bladeId });
    actor.send({ type: "RESET_STACK" });
    actor.send({ type: "CONFIRM_DISCARD" });

    const snap = actor.getSnapshot();
    expect(snap.value).toBe("navigating");
    expect(snap.context.bladeStack).toHaveLength(1);
    expect(snap.context.bladeStack[0].type).toBe("staging-changes");

    actor.stop();
  });

  it("REPLACE_BLADE with dirty top blade enters confirmingDiscard", () => {
    const actor = createTestActor();

    actor.send({
      type: "PUSH_BLADE",
      bladeType: "diff",
      title: "Diff",
      props: { source: { mode: "staging", filePath: "a.ts", staged: false } },
    });
    const bladeId = actor.getSnapshot().context.bladeStack[1].id;

    actor.send({ type: "MARK_DIRTY", bladeId });
    actor.send({
      type: "REPLACE_BLADE",
      bladeType: "settings",
      title: "Settings",
      props: {} as Record<string, never>,
    });

    expect(actor.getSnapshot().value).toBe("confirmingDiscard");

    actor.stop();
  });

  it("POP_TO_INDEX with dirty blade above index enters confirmingDiscard", () => {
    const actor = createTestActor();

    actor.send({
      type: "PUSH_BLADE",
      bladeType: "diff",
      title: "Diff 1",
      props: { source: { mode: "staging", filePath: "a.ts", staged: false } },
    });
    actor.send({
      type: "PUSH_BLADE",
      bladeType: "diff",
      title: "Diff 2",
      props: { source: { mode: "staging", filePath: "b.ts", staged: false } },
    });

    const bladeId = actor.getSnapshot().context.bladeStack[2].id;
    actor.send({ type: "MARK_DIRTY", bladeId });
    actor.send({ type: "POP_TO_INDEX", index: 0 });

    expect(actor.getSnapshot().value).toBe("confirmingDiscard");
    expect(actor.getSnapshot().context.bladeStack).toHaveLength(3); // unchanged

    actor.stop();
  });

  it("RESET_STACK clears all dirty entries", () => {
    const actor = createTestActor();

    actor.send({
      type: "PUSH_BLADE",
      bladeType: "diff",
      title: "Diff",
      props: { source: { mode: "staging", filePath: "a.ts", staged: false } },
    });
    // Mark dirty, then clean so we can reset without confirmation
    const bladeId = actor.getSnapshot().context.bladeStack[1].id;
    actor.send({ type: "MARK_DIRTY", bladeId });
    actor.send({ type: "MARK_CLEAN", bladeId });

    actor.send({ type: "RESET_STACK" });

    expect(Object.keys(actor.getSnapshot().context.dirtyBladeIds)).toHaveLength(
      0,
    );

    actor.stop();
  });

  it("pendingEvent is cleared after CANCEL_DISCARD", () => {
    const actor = createTestActor();

    actor.send({
      type: "PUSH_BLADE",
      bladeType: "diff",
      title: "Diff",
      props: { source: { mode: "staging", filePath: "a.ts", staged: false } },
    });
    const bladeId = actor.getSnapshot().context.bladeStack[1].id;

    actor.send({ type: "MARK_DIRTY", bladeId });
    actor.send({ type: "POP_BLADE" });

    expect(actor.getSnapshot().context.pendingEvent).not.toBeNull();

    actor.send({ type: "CANCEL_DISCARD" });

    expect(actor.getSnapshot().context.pendingEvent).toBeNull();

    actor.stop();
  });

  it("CONFIRM_DISCARD after REPLACE_BLADE performs the replace", () => {
    const actor = createTestActor();

    actor.send({
      type: "PUSH_BLADE",
      bladeType: "diff",
      title: "Diff",
      props: { source: { mode: "staging", filePath: "a.ts", staged: false } },
    });
    const bladeId = actor.getSnapshot().context.bladeStack[1].id;

    actor.send({ type: "MARK_DIRTY", bladeId });
    actor.send({
      type: "REPLACE_BLADE",
      bladeType: "settings",
      title: "Settings",
      props: {} as Record<string, never>,
    });
    actor.send({ type: "CONFIRM_DISCARD" });

    const snap = actor.getSnapshot();
    expect(snap.value).toBe("navigating");
    expect(snap.context.bladeStack).toHaveLength(2);
    expect(snap.context.bladeStack[1].type).toBe("settings");
    expect(snap.context.pendingEvent).toBeNull();
    expect(Object.keys(snap.context.dirtyBladeIds)).toHaveLength(0);

    actor.stop();
  });

  it("CONFIRM_DISCARD after POP_TO_INDEX performs the pop", () => {
    const actor = createTestActor();

    actor.send({
      type: "PUSH_BLADE",
      bladeType: "diff",
      title: "Diff 1",
      props: { source: { mode: "staging", filePath: "a.ts", staged: false } },
    });
    actor.send({
      type: "PUSH_BLADE",
      bladeType: "diff",
      title: "Diff 2",
      props: { source: { mode: "staging", filePath: "b.ts", staged: false } },
    });

    const bladeId = actor.getSnapshot().context.bladeStack[2].id;
    actor.send({ type: "MARK_DIRTY", bladeId });
    actor.send({ type: "POP_TO_INDEX", index: 0 });
    actor.send({ type: "CONFIRM_DISCARD" });

    const snap = actor.getSnapshot();
    expect(snap.value).toBe("navigating");
    expect(snap.context.bladeStack).toHaveLength(1);
    expect(snap.context.bladeStack[0].type).toBe("staging-changes");

    actor.stop();
  });

  it("switching process clears dirty state", () => {
    const actor = createTestActor();

    actor.send({
      type: "SWITCH_WORKFLOW",
      workflow: "topology",
    });

    expect(Object.keys(actor.getSnapshot().context.dirtyBladeIds)).toHaveLength(
      0,
    );
    expect(actor.getSnapshot().context.activeWorkflow).toBe("topology");

    actor.stop();
  });

  it("opening a singleton again returns to it", () => {
    const actor = createTestActor();
    const openSettings = () =>
      actor.send({
        type: "PUSH_BLADE",
        bladeType: "settings",
        title: "Settings",
        props: {},
      });
    openSettings();
    const { id } = actor.getSnapshot().context.bladeStack[1];
    openDiff(actor, "a.ts");
    openSettings();

    const { bladeStack, lastAction } = actor.getSnapshot().context;
    expect(bladeStack.map((b) => b.type)).toEqual([
      "staging-changes",
      "settings",
    ]);
    expect(bladeStack[1].id).toBe(id);
    expect(lastAction).toBe("pop");
    actor.stop();
  });

  it("notifyMaxDepth action is called when push is blocked at max depth", () => {
    const notifyFn = vi.fn();
    const testMachine = navigationMachine.provide({
      actions: {
        notifyMaxDepth: notifyFn,
      },
    });

    const actor = createActor(testMachine);
    actor.start();

    // Fill to max depth (default 8)
    for (let i = 0; i < 8; i++) {
      actor.send({
        type: "PUSH_BLADE",
        bladeType: "diff",
        title: `Diff ${i}`,
        props: {
          source: { mode: "staging", filePath: `f${i}.ts`, staged: false },
        },
      });
    }

    // This should trigger notifyMaxDepth
    expect(notifyFn).toHaveBeenCalled();

    actor.stop();
  });
});

describe("navigationMachine — workflow registry resilience", () => {
  const STAGING = {
    id: "staging",
    label: "Staging",
    rootBlade: {
      type: "staging-changes",
      title: "Changes",
      props: {} as Record<string, never>,
    },
  } as const;

  beforeEach(() => {
    clearWorkflows();
  });

  it("starts on the placeholder root when nothing is registered, then heals on WORKFLOWS_CHANGED", () => {
    const actor = createTestActor();
    expect(actor.getSnapshot().context.activeWorkflow).toBe("");
    expect(actor.getSnapshot().context.bladeStack[0]?.type).toBe("empty");

    registerWorkflow(STAGING);
    actor.send({ type: "WORKFLOWS_CHANGED" });

    const snap = actor.getSnapshot();
    expect(snap.context.activeWorkflow).toBe("staging");
    expect(snap.context.bladeStack).toHaveLength(1);
    expect(snap.context.bladeStack[0]?.type).toBe("staging-changes");
    expect(snap.context.lastAction).toBe("reset");
    actor.stop();
  });

  it("WORKFLOWS_CHANGED is a no-op when the active workflow is registered", () => {
    registerWorkflow(STAGING);
    const actor = createTestActor();
    const stackBefore = actor.getSnapshot().context.bladeStack;

    actor.send({ type: "WORKFLOWS_CHANGED" });

    expect(actor.getSnapshot().context.bladeStack).toBe(stackBefore);
    expect(actor.getSnapshot().context.lastAction).toBe("init");
    actor.stop();
  });

  it("WORKFLOWS_CHANGED heals even while confirming a discard", () => {
    const actor = createTestActor();
    actor.send({
      type: "PUSH_BLADE",
      bladeType: "settings",
      title: "Settings",
      props: {},
    });
    const settingsId = actor.getSnapshot().context.bladeStack[1]?.id ?? "";
    actor.send({ type: "MARK_DIRTY", bladeId: settingsId });
    actor.send({ type: "POP_BLADE" });
    expect(actor.getSnapshot().value).toBe("confirmingDiscard");

    registerWorkflow(STAGING);
    actor.send({ type: "WORKFLOWS_CHANGED" });

    const snap = actor.getSnapshot();
    expect(snap.value).toBe("confirmingDiscard");
    expect(snap.context.activeWorkflow).toBe("staging");
    expect(snap.context.bladeStack[0]?.type).toBe("staging-changes");
    expect(snap.context.bladeStack[1]?.type).toBe("settings");
    actor.stop();
  });

  it("SWITCH_WORKFLOW to an unknown workflow resolves to the default", () => {
    registerWorkflow(STAGING);
    const actor = createTestActor();

    actor.send({ type: "SWITCH_WORKFLOW", workflow: "does-not-exist" });

    const snap = actor.getSnapshot();
    expect(snap.context.activeWorkflow).toBe("staging");
    expect(snap.context.bladeStack[0]?.type).toBe("staging-changes");
    actor.stop();
  });

  it("RESET_STACK repairs an unknown active workflow", () => {
    const actor = createTestActor();
    expect(actor.getSnapshot().context.activeWorkflow).toBe("");

    registerWorkflow(STAGING);
    actor.send({ type: "RESET_STACK" });

    const snap = actor.getSnapshot();
    expect(snap.context.activeWorkflow).toBe("staging");
    expect(snap.context.bladeStack[0]?.type).toBe("staging-changes");
    actor.stop();
  });

  it("rootBladeForWorkflow never returns the placeholder once a workflow exists", () => {
    registerWorkflow(STAGING);
    expect(rootBladeForWorkflow("").type).toBe("staging-changes");
    expect(rootBladeForWorkflow("unknown").type).toBe("staging-changes");
    expect(rootBladeForWorkflow("staging").type).toBe("staging-changes");
  });
});
