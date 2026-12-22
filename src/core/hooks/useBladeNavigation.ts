import { useSelector } from "@xstate/react";
import { useBlade } from "@/framework/layout/bladeContext";
import { outsideOrigin } from "@/framework/layout/bladeOpener";
import { getBladeRegistration } from "@/framework/layout/bladeRegistry";
import { useNavigationActorRef } from "@/framework/layout/navigation/context";
import {
  selectActiveWorkflow,
  selectBladeStack,
  selectDirtyBladeIds,
  selectLastAction,
} from "@/framework/layout/navigation/selectors";
import type {
  BladePropsMap,
  BladeType,
  CoreBladeType,
  WorkflowType,
} from "@/framework/layout/navigation/types";
import type { FileChange } from "../../bindings";
import { bladeTypeForFile } from "../lib/fileTypeUtils";

export function useBladeNavigation() {
  const actorRef = useNavigationActorRef();
  const bladeStack = useSelector(actorRef, selectBladeStack);
  const activeWorkflow = useSelector(actorRef, selectActiveWorkflow);
  const lastAction = useSelector(actorRef, selectLastAction);
  const dirtyBladeIds = useSelector(actorRef, selectDirtyBladeIds);

  const current = useBlade();
  // What a blade opens goes right after it, even when it is not the last one.
  const originFor = (type: string) => current?.blade.id ?? outsideOrigin(type);
  // A blade closes itself, and what was opened from it.
  const goBack = () =>
    current && current.index > 0
      ? actorRef.send({ type: "POP_TO_INDEX", index: current.index - 1 })
      : actorRef.send({ type: "POP_BLADE" });

  /** Type-safe blade opener for core blades */
  function openBlade<K extends CoreBladeType>(
    type: K,
    props: BladePropsMap[K],
    title?: string,
  ): void;
  /** Blade opener for extension blade types */
  function openBlade(
    type: string,
    props: Record<string, unknown>,
    title?: string,
  ): void;
  function openBlade(
    type: string,
    props: Record<string, unknown>,
    title?: string,
  ) {
    const reg = getBladeRegistration(type);
    const resolvedTitle =
      title ??
      (typeof reg?.defaultTitle === "function"
        ? reg.defaultTitle(props as any)
        : (reg?.defaultTitle ?? type));

    actorRef.send({
      type: "PUSH_BLADE",
      bladeType: type as BladeType,
      title: resolvedTitle,
      props,
      from: originFor(type),
    });
  }

  /** Push a diff/viewer blade for a historical commit file */
  function openDiff(oid: string, filePath: string) {
    const type = bladeTypeForFile(filePath);
    const title = filePath.split("/").pop() || filePath;

    if (type === "diff" || type === "viewer-markdown") {
      openBlade("diff", { source: { mode: "commit", oid, filePath } }, title);
    } else if (type === "viewer-image") {
      openBlade("viewer-image", { filePath, oid }, title);
    } else {
      actorRef.send({
        type: "PUSH_BLADE",
        bladeType: type,
        title,
        props: { filePath, oid } as Record<string, unknown>,
        from: originFor(type),
      });
    }
  }

  /** Push a diff/viewer blade for a staging (working-tree) file */
  function openStagingDiff(
    file: FileChange,
    section: "staged" | "unstaged" | "untracked",
  ) {
    const type = bladeTypeForFile(file.path);
    const title = file.path.split("/").pop() || file.path;

    if (type === "diff" || type === "viewer-markdown") {
      openBlade(
        "diff",
        {
          source: {
            mode: "staging",
            filePath: file.path,
            staged: section === "staged",
          },
        },
        title,
      );
    } else if (type === "viewer-image") {
      openBlade("viewer-image", { filePath: file.path }, title);
    } else {
      actorRef.send({
        type: "PUSH_BLADE",
        bladeType: type,
        title,
        props: { filePath: file.path } as Record<string, unknown>,
        from: originFor(type),
      });
    }
  }

  /** Type-safe pushBlade for core blade types */
  function pushBlade<K extends CoreBladeType>(blade: {
    type: K;
    title: string;
    props: BladePropsMap[K];
  }): void;
  /** pushBlade for extension blade types */
  function pushBlade(blade: {
    type: string;
    title: string;
    props: Record<string, unknown>;
  }): void;
  function pushBlade(blade: {
    type: string;
    title: string;
    props: Record<string, unknown>;
  }) {
    actorRef.send({
      type: "PUSH_BLADE",
      bladeType: blade.type as BladeType,
      title: blade.title,
      props: blade.props,
      from: originFor(blade.type),
    });
  }

  /** Type-safe replaceBlade for core blade types */
  function replaceBlade<K extends CoreBladeType>(blade: {
    type: K;
    title: string;
    props: BladePropsMap[K];
  }): void;
  /** replaceBlade for extension blade types */
  function replaceBlade(blade: {
    type: string;
    title: string;
    props: Record<string, unknown>;
  }): void;
  function replaceBlade(blade: {
    type: string;
    title: string;
    props: Record<string, unknown>;
  }) {
    actorRef.send({
      type: "REPLACE_BLADE",
      bladeType: blade.type as BladeType,
      title: blade.title,
      props: blade.props,
      from: current?.blade.id,
    });
  }

  return {
    openBlade,
    openDiff,
    openStagingDiff,
    goBack,
    goToRoot: () => actorRef.send({ type: "RESET_STACK" }),
    pushBlade,
    popBlade: () => actorRef.send({ type: "POP_BLADE" }),
    popToIndex: (index: number) =>
      actorRef.send({ type: "POP_TO_INDEX", index }),
    replaceBlade,
    resetStack: () => actorRef.send({ type: "RESET_STACK" }),
    setWorkflow: (workflow: WorkflowType) =>
      actorRef.send({ type: "SWITCH_WORKFLOW", workflow }),
    markDirty: (bladeId: string) =>
      actorRef.send({ type: "MARK_DIRTY", bladeId }),
    markClean: (bladeId: string) =>
      actorRef.send({ type: "MARK_CLEAN", bladeId }),
    bladeStack,
    activeWorkflow,
    lastAction,
    dirtyBladeIds,
  };
}
