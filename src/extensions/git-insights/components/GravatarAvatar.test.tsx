import { act, fireEvent, render, screen } from "@testing-library/react";
import { usePreferencesStore } from "../../../core/stores/domain/preferences";
import { GravatarAvatar } from "./GravatarAvatar";

it("shows the initial until the picture is there, for each author anew", async () => {
  const { container, rerender } = render(
    <GravatarAvatar email="ann@example.test" name="Ann" />,
  );
  const picture = async (src?: string | null) => {
    await vi.waitFor(() => {
      const found = container.querySelector("img");
      expect(found).not.toBeNull();
      expect(found?.getAttribute("src")).not.toBe(src);
    });
    return container.querySelector("img") as HTMLImageElement;
  };
  const avatar = () => screen.getByRole("img", { name: /Avatar for/ });
  const first = await picture();
  expect(avatar()).toHaveTextContent("A");
  const src = first.getAttribute("src");
  fireEvent.error(first);
  expect(container.querySelector("img")).toBeNull();
  expect(avatar()).toHaveTextContent("A");

  // The failure was Ann's
  rerender(<GravatarAvatar email="bob@example.test" name="Bob" />);
  fireEvent.load(await picture(src));
  expect(avatar()).toHaveTextContent("");
  expect(container.querySelector("img")).not.toBeNull();
});

it("asks for no picture when the setting is off", async () => {
  const avatar = <GravatarAvatar email="ann@example.test" name="Ann" />;
  const { container } = render(avatar);
  await vi.waitFor(() => expect(container.querySelector("img")).not.toBeNull());
  await act(() =>
    usePreferencesStore
      .getState()
      .updateSetting("appearance", "authorPictures", false),
  );
  expect(container.querySelector("img")).toBeNull();
  // Whose address is known already
  expect(render(avatar).container.querySelector("img")).toBeNull();
});
