import { and, assign, setup } from "xstate";
import { toast } from "../../stores/toast";
import { isSingletonBlade } from "../bladeRegistry";
import {
  isEmptyRootBlade,
  resolveWorkflowId,
  rootBladeForWorkflow,
} from "./actions";
import type { NavigationContext, NavigationEvent, TypedBlade } from "./types";
import { getDefaultWorkflowId, getWorkflow } from "./workflowRegistry";

const DEFAULT_MAX_STACK_DEPTH = 8;

type PushEvent = Extract<NavigationEvent, { type: "PUSH_BLADE" }>;
type ReplaceEvent = Extract<NavigationEvent, { type: "REPLACE_BLADE" }>;

function newBlade(event: PushEvent | ReplaceEvent): TypedBlade {
  return {
    id: crypto.randomUUID(),
    type: event.bladeType,
    title: event.title,
    props: event.props,
  } as TypedBlade;
}

/** Position of the blade an event comes from, or of the top blade. */
function originIndex(stack: TypedBlade[], from: string | undefined): number {
  const index = from ? stack.findIndex((b) => b.id === from) : -1;
  return index >= 0 ? index : stack.length - 1;
}

/**
 * The stack after opening a blade. It goes right after the blade it was opened
 * from, in place of whatever was there; a blade that already shows the same
 * thing, or an open singleton, is returned to rather than opened twice.
 */
function stackAfterPush(stack: TypedBlade[], event: PushEvent): TypedBlade[] {
  let depth = originIndex(stack, event.from) + 1;
  if (isSingletonBlade(event.bladeType)) {
    const open = stack.findIndex((b) => b.type === event.bladeType);
    if (open === 0) return stack.slice(0, 1);
    if (open > 0) depth = Math.min(depth, open);
  }
  const existing = stack[depth];
  const isSame =
    existing?.type === event.bladeType &&
    JSON.stringify(existing.props) === JSON.stringify(event.props);
  return [...stack.slice(0, depth), isSame ? existing : newBlade(event)];
}

function stackAfterReplace(
  stack: TypedBlade[],
  event: ReplaceEvent,
): TypedBlade[] {
  return [...stack.slice(0, originIndex(stack, event.from)), newBlade(event)];
}

/** Context after moving to `bladeStack`: the blades it closed are not dirty. */
function moveTo(
  context: NavigationContext,
  bladeStack: TypedBlade[],
  lastAction: NavigationContext["lastAction"],
) {
  const dirtyBladeIds = { ...context.dirtyBladeIds };
  for (const blade of context.bladeStack)
    if (!bladeStack.includes(blade)) delete dirtyBladeIds[blade.id];
  return { bladeStack, dirtyBladeIds, lastAction };
}

function push(context: NavigationContext, event: PushEvent) {
  const next = stackAfterPush(context.bladeStack, event);
  const growth = next.length - context.bladeStack.length;
  if (context.bladeStack.includes(next[next.length - 1]))
    return growth === 0 ? {} : moveTo(context, next, "pop");
  return moveTo(context, next, growth > 0 ? "push" : "replace");
}

export const navigationMachine = setup({
  types: {
    context: {} as NavigationContext,
    events: {} as NavigationEvent,
  },
  guards: {
    exceedsMaxDepth: ({ context, event }) =>
      event.type === "PUSH_BLADE" &&
      stackAfterPush(context.bladeStack, event).length > context.maxStackDepth,
    /** Opening or replacing a blade would close one with unsaved changes. */
    closesDirtyBlade: ({ context, event }) => {
      if (event.type !== "PUSH_BLADE" && event.type !== "REPLACE_BLADE")
        return false;
      const next =
        event.type === "PUSH_BLADE"
          ? stackAfterPush(context.bladeStack, event)
          : stackAfterReplace(context.bladeStack, event);
      return context.bladeStack.some(
        (b) => context.dirtyBladeIds[b.id] && !next.includes(b),
      );
    },
    hasMultipleBlades: ({ context }) => context.bladeStack.length > 1,
    hasDirtyBlades: ({ context }) =>
      Object.keys(context.dirtyBladeIds).length > 0,
    isTopBladeDirty: ({ context }) => {
      const topBlade = context.bladeStack[context.bladeStack.length - 1];
      return topBlade ? !!context.dirtyBladeIds[topBlade.id] : false;
    },
    isValidIndex: ({ event }) => {
      if (event.type !== "POP_TO_INDEX") return false;
      return event.index >= 0;
    },
    hasDirtyBladesAboveIndex: ({ context, event }) => {
      if (event.type !== "POP_TO_INDEX") return false;
      const bladesAbove = context.bladeStack.slice(event.index + 1);
      return bladesAbove.some((b) => !!context.dirtyBladeIds[b.id]);
    },
    /**
     * The active workflow is not registered (actor created before the
     * workflows, or the workflow was removed) or the root is the "empty"
     * placeholder — the stack needs to be re-rooted on a registered workflow.
     */
    needsWorkflowHeal: ({ context }) =>
      !getWorkflow(context.activeWorkflow) ||
      isEmptyRootBlade(context.bladeStack[0]),
  },
  actions: {
    pushBlade: assign(({ context, event }) =>
      event.type === "PUSH_BLADE" ? push(context, event) : {},
    ),
    popBlade: assign(({ context }) =>
      moveTo(context, context.bladeStack.slice(0, -1), "pop"),
    ),
    popToIndex: assign(({ context, event }) =>
      event.type === "POP_TO_INDEX"
        ? moveTo(context, context.bladeStack.slice(0, event.index + 1), "pop")
        : {},
    ),
    replaceBlade: assign(({ context, event }) =>
      event.type === "REPLACE_BLADE"
        ? moveTo(
            context,
            stackAfterReplace(context.bladeStack, event),
            "replace",
          )
        : {},
    ),
    resetStack: assign(({ context }) => {
      const workflow = resolveWorkflowId(context.activeWorkflow);
      return {
        activeWorkflow: workflow,
        bladeStack: [rootBladeForWorkflow(workflow)],
        dirtyBladeIds: {} as Record<string, true>,
        lastAction: "reset" as const,
      };
    }),
    switchWorkflow: assign(({ event }) => {
      if (event.type !== "SWITCH_WORKFLOW") return {};
      // Unknown ids (e.g. a persisted workflow whose extension is gone) fall
      // back to the default workflow instead of producing an unusable root.
      const workflow = resolveWorkflowId(event.workflow);
      return {
        activeWorkflow: workflow,
        bladeStack: [rootBladeForWorkflow(workflow)],
        dirtyBladeIds: {} as Record<string, true>,
        lastAction: "reset" as const,
      };
    }),
    healWorkflow: assign(({ context }) => {
      const workflow = resolveWorkflowId(context.activeWorkflow);
      // Replace only the root; anything pushed on top of it is preserved.
      return {
        activeWorkflow: workflow,
        bladeStack: [
          rootBladeForWorkflow(workflow),
          ...context.bladeStack.slice(1),
        ],
        lastAction: "reset" as const,
      };
    }),
    markDirty: assign(({ context, event }) => {
      if (event.type !== "MARK_DIRTY") return {};
      return {
        dirtyBladeIds: {
          ...context.dirtyBladeIds,
          [event.bladeId]: true as const,
        },
      };
    }),
    markClean: assign(({ context, event }) => {
      if (event.type !== "MARK_CLEAN") return {};
      const { [event.bladeId]: _, ...rest } = context.dirtyBladeIds;
      return { dirtyBladeIds: rest };
    }),
    storePendingEvent: assign(({ event }) => ({
      pendingEvent: event,
    })),
    clearPendingEvent: assign({
      pendingEvent: () => null as NavigationEvent | null,
    }),
    replayPendingEvent: assign(({ context }) => {
      const pending = context.pendingEvent;
      if (!pending) {
        return { pendingEvent: null, dirtyBladeIds: {} };
      }

      const base = {
        pendingEvent: null as NavigationEvent | null,
        dirtyBladeIds: {} as Record<string, true>,
      };

      switch (pending.type) {
        case "PUSH_BLADE":
          return { pendingEvent: null, ...push(context, pending) };
        case "POP_BLADE":
          return {
            pendingEvent: null,
            ...moveTo(context, context.bladeStack.slice(0, -1), "pop"),
          };
        case "POP_TO_INDEX":
          return {
            pendingEvent: null,
            ...moveTo(
              context,
              context.bladeStack.slice(0, pending.index + 1),
              "pop",
            ),
          };
        case "REPLACE_BLADE":
          return {
            pendingEvent: null,
            ...moveTo(
              context,
              stackAfterReplace(context.bladeStack, pending),
              "replace",
            ),
          };
        case "RESET_STACK": {
          const workflow = resolveWorkflowId(context.activeWorkflow);
          return {
            ...base,
            activeWorkflow: workflow,
            bladeStack: [rootBladeForWorkflow(workflow)],
            lastAction: "reset" as const,
          };
        }
        case "SWITCH_WORKFLOW": {
          const workflow = resolveWorkflowId(pending.workflow);
          return {
            ...base,
            activeWorkflow: workflow,
            bladeStack: [rootBladeForWorkflow(workflow)],
            lastAction: "reset" as const,
          };
        }
        default:
          return base;
      }
    }),
    notifyMaxDepth: () => {
      // Side effect: toast notification. Overridable via machine.provide() in tests.
      toast.info("Maximum blade depth reached. Close some blades first.");
    },
  },
}).createMachine({
  id: "bladeNavigation",
  initial: "navigating",
  context: () => ({
    activeWorkflow: getDefaultWorkflowId(),
    bladeStack: [rootBladeForWorkflow(getDefaultWorkflowId())],
    dirtyBladeIds: {} as Record<string, true>,
    lastAction: "init" as const,
    maxStackDepth: DEFAULT_MAX_STACK_DEPTH,
    pendingEvent: null as NavigationEvent | null,
  }),
  // Root-level so it applies in every state: the registry can change at any
  // time (extension activation, production chunk evaluation order).
  on: {
    WORKFLOWS_CHANGED: {
      guard: "needsWorkflowHeal",
      actions: "healWorkflow",
    },
  },
  states: {
    navigating: {
      on: {
        PUSH_BLADE: [
          {
            guard: "exceedsMaxDepth",
            actions: "notifyMaxDepth",
          },
          {
            guard: "closesDirtyBlade",
            target: "confirmingDiscard",
            actions: "storePendingEvent",
          },
          {
            actions: "pushBlade",
          },
        ],
        POP_BLADE: [
          {
            guard: and(["hasMultipleBlades", "isTopBladeDirty"]),
            target: "confirmingDiscard",
            actions: "storePendingEvent",
          },
          {
            guard: "hasMultipleBlades",
            actions: "popBlade",
          },
        ],
        POP_TO_INDEX: [
          {
            guard: and(["isValidIndex", "hasDirtyBladesAboveIndex"]),
            target: "confirmingDiscard",
            actions: "storePendingEvent",
          },
          {
            guard: "isValidIndex",
            actions: "popToIndex",
          },
        ],
        REPLACE_BLADE: [
          {
            guard: "closesDirtyBlade",
            target: "confirmingDiscard",
            actions: "storePendingEvent",
          },
          {
            actions: "replaceBlade",
          },
        ],
        RESET_STACK: [
          {
            guard: "hasDirtyBlades",
            target: "confirmingDiscard",
            actions: "storePendingEvent",
          },
          {
            actions: "resetStack",
          },
        ],
        SWITCH_WORKFLOW: [
          {
            guard: "hasDirtyBlades",
            target: "confirmingDiscard",
            actions: "storePendingEvent",
          },
          {
            actions: "switchWorkflow",
          },
        ],
        MARK_DIRTY: {
          actions: "markDirty",
        },
        MARK_CLEAN: {
          actions: "markClean",
        },
      },
    },
    confirmingDiscard: {
      on: {
        CONFIRM_DISCARD: {
          target: "navigating",
          actions: "replayPendingEvent",
        },
        CANCEL_DISCARD: {
          target: "navigating",
          actions: "clearPendingEvent",
        },
      },
    },
  },
});
