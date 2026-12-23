import { useGitOpsStore } from "../../../core/stores/domain/git-ops";
import { usePreferencesStore } from "../../../core/stores/domain/preferences";
import { createBranchInfo, createRepoStatus } from "../../../core/test-utils";
import { switchToBranch } from "../lib/switchToBranch";

it("remembers the branch that was checked out, whatever the remote is called", async () => {
  const recordBranchVisit = vi.fn(async () => {});
  usePreferencesStore.setState({ recordBranchVisit });
  useGitOpsStore.setState({
    repoStatus: createRepoStatus({ repoPath: "/r" }),
    checkoutRemoteBranch: async () => {
      useGitOpsStore.setState({
        branchList: [createBranchInfo({ name: "topic", isHead: true })],
      });
      return true;
    },
  });
  await switchToBranch("team/fork/topic", true);
  expect(recordBranchVisit).toHaveBeenCalledWith("/r", "topic");
});
