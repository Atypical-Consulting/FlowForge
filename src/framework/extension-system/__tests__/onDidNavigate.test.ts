import { afterEach, expect, it } from "vitest";
import { getNavigationActor } from "../../layout/navigation/context";
import { ExtensionAPI } from "../ExtensionAPI";

const actor = getNavigationActor();
afterEach(() => actor.send({ type: "RESET_STACK" }));

it("reports every blade opened, also two in a row", () => {
  const api = new ExtensionAPI("test");
  const seen: string[] = [];
  api.onDidNavigate((e) => seen.push(`${e.action} ${e.stackDepth}`));
  const open = (title: string) =>
    actor.send({
      type: "PUSH_BLADE",
      bladeType: "commit-details",
      title,
      props: { oid: title },
    });

  open("a");
  open("b");
  actor.send({ type: "MARK_DIRTY", bladeId: "x" });
  actor.send({ type: "MARK_CLEAN", bladeId: "x" });
  actor.send({ type: "POP_BLADE" });
  actor.send({ type: "POP_BLADE" });

  expect(seen).toEqual(["push 2", "push 3", "pop 2", "pop 1"]);
  api.cleanup();
});
