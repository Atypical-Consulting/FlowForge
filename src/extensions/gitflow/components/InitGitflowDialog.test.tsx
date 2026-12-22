import { useToastStore } from "@/framework/stores/toast";
import { useGitOpsStore } from "../../../core/stores/domain/git-ops";
import {
  fireEvent,
  render,
  screen,
  waitFor,
} from "../../../core/test-utils/render";

vi.mock("../../../core/lib/repositoryRefresh", () => ({
  refreshRepositoryState: () => Promise.reject(new Error("tags: locked")),
}));

import { InitGitflowDialog } from "./InitGitflowDialog";

it("closes once initialised, even when the refresh fails", async () => {
  useGitOpsStore.setState({
    initGitflow: async () => ({
      developCreated: true,
      switchedToDevelop: true,
      developPushed: false,
      pushError: null,
    }),
  } as never);
  const onOpenChange = vi.fn();
  render(<InitGitflowDialog open onOpenChange={onOpenChange} />);
  fireEvent.click(screen.getByRole("button", { name: "Initialize Gitflow" }));

  await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false));
  const messages = useToastStore.getState().toasts.map((t) => t.message);
  expect(messages).toContainEqual(expect.stringContaining("tags: locked"));
  expect(messages).toContainEqual(
    expect.stringContaining("Gitflow initialized!"),
  );
});

it("does not suggest develop as the main branch of a clone that starts on it", () => {
  useGitOpsStore.setState({
    gitflowStatus: {
      currentBranch: "develop",
      context: {
        hasMain: false,
        hasDevelop: true,
        config: { mainBranch: "main", developBranch: "develop" },
      },
    },
  } as never);
  render(<InitGitflowDialog open onOpenChange={() => {}} />);
  expect(screen.getByLabelText("Main branch")).toHaveValue("main");
});
