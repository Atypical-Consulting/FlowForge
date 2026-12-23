import { usePreferencesStore } from "../../../core/stores/domain/preferences";
import { fireEvent, render, screen } from "../../../core/test-utils/render";
import { RepoSwitcher } from "./RepoSwitcher";

describe("RepoSwitcher", () => {
  it("closes on Escape after a click, without triggering the global go-back shortcut", () => {
    const goBack = vi.fn();
    document.addEventListener("keydown", goBack);
    usePreferencesStore.setState({ navRepoDropdownOpen: true });
    render(<RepoSwitcher onSelectRepo={vi.fn()} />);

    // On macOS a click does not focus the button, so the key goes to the body
    fireEvent.keyDown(document.body, { key: "Escape" });
    document.removeEventListener("keydown", goBack);

    expect(usePreferencesStore.getState().navRepoDropdownOpen).toBe(false);
    expect(goBack).not.toHaveBeenCalled();
  });

  it("is walked through and left again from the keyboard", () => {
    usePreferencesStore.setState({
      navRepoDropdownOpen: true,
      navPinnedRepoPaths: ["/a", "/b"],
    });
    const onSelectRepo = vi.fn();
    render(<RepoSwitcher onSelectRepo={onSelectRepo} />);
    const list = screen.getByRole("listbox");
    expect(list).toHaveFocus();

    fireEvent.keyDown(list, { key: "ArrowDown" });
    expect(list).toHaveAttribute(
      "aria-activedescendant",
      screen.getAllByRole("option")[0].id,
    );

    // The pin is a button of its own, not a part of the option
    const pin = screen.getAllByRole("button", { name: "Unpin repository" })[1];
    expect(pin.closest("[role=option]")).toBeNull();
    fireEvent.keyDown(pin, { key: "Enter" });
    expect(onSelectRepo).not.toHaveBeenCalled();

    fireEvent.keyDown(list, { key: "Escape" });
    expect(screen.getByRole("button", { name: /^Repository/ })).toHaveFocus();
  });
});
