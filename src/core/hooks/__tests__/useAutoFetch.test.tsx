import { commands } from "@/bindings";
import { useGitOpsStore } from "../../stores/domain/git-ops";
import { usePreferencesStore } from "../../stores/domain/preferences";
import { createRepoStatus, render } from "../../test-utils";
import { useAutoFetch } from "../useAutoFetch";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn(), Channel: class {} }));

function Harness() {
  useAutoFetch();
  return null;
}

it("fetches the open repository at the chosen interval", async () => {
  vi.useFakeTimers();
  const fetch = vi
    .spyOn(commands, "fetchFromRemote")
    .mockResolvedValue({ status: "ok", data: {} as never });
  vi.spyOn(commands, "getRemotes").mockResolvedValue({
    status: "ok",
    data: [{ name: "upstream", url: "" }],
  });
  const { settingsData } = usePreferencesStore.getState();
  usePreferencesStore.setState({
    settingsData: {
      ...settingsData,
      git: { defaultRemote: "upstream", autoFetchInterval: 5 },
    },
  });
  useGitOpsStore.setState({ repoStatus: createRepoStatus() });
  const { unmount } = render(<Harness />);

  await vi.advanceTimersByTimeAsync(4 * 60_000);
  expect(fetch).not.toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(6 * 60_000);
  expect(fetch).toHaveBeenCalledTimes(2);
  expect(fetch.mock.calls[0][0]).toBe("upstream");

  unmount();
  await vi.advanceTimersByTimeAsync(10 * 60_000);
  expect(fetch).toHaveBeenCalledTimes(2);
  vi.useRealTimers();
});

it("leaves a repository without a remote alone", async () => {
  vi.useFakeTimers();
  const fetch = vi.spyOn(commands, "fetchFromRemote").mockClear();
  vi.spyOn(commands, "getRemotes").mockResolvedValue({
    status: "ok",
    data: [],
  });
  const { settingsData } = usePreferencesStore.getState();
  usePreferencesStore.setState({
    settingsData: {
      ...settingsData,
      git: { defaultRemote: "origin", autoFetchInterval: 5 },
    },
  });
  useGitOpsStore.setState({ repoStatus: createRepoStatus() });
  const { unmount } = render(<Harness />);
  await vi.advanceTimersByTimeAsync(6 * 60_000);
  expect(fetch).not.toHaveBeenCalled();
  unmount();
  vi.useRealTimers();
});

it("never asks for a passphrase", async () => {
  vi.useFakeTimers();
  const fetch = vi
    .spyOn(commands, "fetchFromRemote")
    .mockClear()
    .mockResolvedValue({ status: "ok", data: {} as never });
  vi.spyOn(commands, "getRemotes").mockResolvedValue({
    status: "ok",
    data: [{ name: "origin", url: "" }],
  });
  const answer = vi
    .spyOn(commands, "answerQuestion")
    .mockResolvedValue({ status: "ok", data: null });
  const { settingsData } = usePreferencesStore.getState();
  usePreferencesStore.setState({
    settingsData: {
      ...settingsData,
      git: { defaultRemote: "origin", autoFetchInterval: 5 },
    },
  });
  useGitOpsStore.setState({ repoStatus: createRepoStatus() });
  const { unmount } = render(<Harness />);
  await vi.advanceTimersByTimeAsync(6 * 60_000);
  const channel = fetch.mock.calls[0][1];
  channel.onmessage({ event: "question", data: { id: 3, prompt: "?" } });
  expect(answer).toHaveBeenCalledWith(3, null);
  unmount();
  vi.useRealTimers();
});
