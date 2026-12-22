import { usePreferencesStore } from "../../../core/stores/domain/preferences";
import { fireEvent, render } from "../../../core/test-utils/render";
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
});
