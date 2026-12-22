import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { BladeContainer } from "../BladeContainer";
import { useBlade, useOpenChildProps } from "../bladeContext";
import { openBlade } from "../bladeOpener";
import { registerBlade } from "../bladeRegistry";
import { getNavigationActor, NavigationProvider } from "../navigation/context";

const actor = getNavigationActor();
let containerWidth = 1200;

function open(type: string, name: string, from?: string) {
  act(() =>
    actor.send({
      type: "PUSH_BLADE",
      bladeType: type,
      title: name,
      props: { name },
      from,
    } as never),
  );
}

function List() {
  const id = useBlade()?.blade.id;
  const openName = useOpenChildProps("test-item")?.name;
  return (
    <>
      <input aria-label="Filter" />
      {["one", "two"].map((name) => (
        <button
          key={name}
          type="button"
          aria-current={openName === name || undefined}
          onClick={() => open("test-item", name, id)}
        >
          {name}
        </button>
      ))}
    </>
  );
}

beforeEach(() => {
  containerWidth = 1200;
  vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockImplementation(
    () => containerWidth,
  );
  registerBlade({ type: "test-list", defaultTitle: "List", component: List });
  registerBlade({
    type: "test-item",
    defaultTitle: (p: { name: string }) => p.name,
    component: ({ name }: { name: string }) => <p>content of {name}</p>,
  });
  actor.send({ type: "RESET_STACK" });
  open("test-list", "List");
});

afterEach(() => vi.restoreAllMocks());

const show = (props = {}) =>
  render(
    <NavigationProvider>
      <BladeContainer {...props} />
    </NavigationProvider>,
  );

it("keeps the parent beside the open blade, as it was, and marks the open item", () => {
  show();
  fireEvent.change(screen.getByLabelText("Filter"), {
    target: { value: "abc" },
  });
  fireEvent.click(screen.getByRole("button", { name: "one" }));
  expect(screen.getByText("content of one")).toBeVisible();
  expect(screen.getByLabelText("Filter")).toBeVisible();
  expect(screen.getByLabelText("Filter")).toHaveValue("abc");

  fireEvent.click(screen.getByRole("button", { name: "two" }));
  expect(screen.getByText("content of two")).toBeVisible();
  expect(screen.queryByText("content of one")).toBeNull();
  expect(screen.getByRole("button", { name: "two" })).toHaveAttribute(
    "aria-current",
    "true",
  );
});

it("collapses the parent to a strip without room for both", () => {
  containerWidth = 700;
  show();
  fireEvent.change(screen.getByLabelText("Filter"), {
    target: { value: "abc" },
  });
  open("test-item", "one");
  expect(screen.getByLabelText("Filter")).not.toBeVisible();
  fireEvent.click(screen.getByRole("button", { name: "Return to List" }));
  expect(screen.getByLabelText("Filter")).toBeVisible();
  expect(screen.getByLabelText("Filter")).toHaveValue("abc");
});

it("collapses the parent while the open blade is expanded", () => {
  open("test-item", "one");
  show({ isFocusMode: true, onToggleFocusMode: () => {} });
  expect(screen.getByLabelText("Filter")).not.toBeVisible();
  expect(screen.getByRole("button", { name: "Restore blade" })).toBeVisible();
});

it("resizes the parent, within what the open blade leaves", () => {
  open("test-item", "one");
  const onBladeResize = vi.fn();
  show({ bladeWidths: { "test-list": 400 }, onBladeResize });
  const handle = screen.getByRole("separator", { name: "Resize List" });
  expect(handle).toHaveAttribute("aria-valuenow", "400");
  fireEvent.keyDown(handle, { key: "ArrowRight" });
  expect(onBladeResize).toHaveBeenLastCalledWith("test-list", 424);
  fireEvent.doubleClick(handle);
  expect(onBladeResize).toHaveBeenLastCalledWith("test-list", null);
});

it("moves the focus into the blade that opens, and back to what opened it", async () => {
  show();
  const one = screen.getByRole("button", { name: "one" });
  Object.defineProperty(one, "offsetParent", { get: () => document.body });
  one.focus();
  fireEvent.click(one);
  await vi.waitFor(() =>
    expect(screen.getByRole("region", { name: "one" })).toHaveFocus(),
  );
  act(() => actor.send({ type: "POP_BLADE" }));
  await vi.waitFor(() => expect(one).toHaveFocus());
});

it("has one tool open at a time, over what was being read", () => {
  for (const type of ["tool-a", "tool-b"])
    registerBlade({
      type,
      defaultTitle: type,
      singleton: true,
      component: () => null,
    });
  open("test-item", "one");
  const types = () =>
    actor.getSnapshot().context.bladeStack.map((b) => b.type as string);
  const before = types();
  openBlade("tool-a", {});
  openBlade("test-item", { name: "of a" });
  openBlade("tool-b", {});
  expect(types()).toEqual([...before, "tool-b"]);
});
