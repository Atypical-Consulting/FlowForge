import { render, screen } from "@testing-library/react";
import { useToastStore } from "@/framework/stores/toast";
import { useGitHubStore } from "../githubStore";
import { GitHubStatusButton } from "./GitHubStatusButton";

const mockCommands = vi.hoisted(() => ({ githubDetectRemotes: vi.fn() }));
vi.mock("../../../bindings", () => ({ commands: mockCommands }));

it("names the linked repository, without a toast on opening", async () => {
  useToastStore.getState().clearAll();
  useGitHubStore.setState({ isAuthenticated: true, username: "octocat" });
  mockCommands.githubDetectRemotes.mockResolvedValue({
    status: "ok",
    data: [{ remoteName: "origin", owner: "acme", repo: "shop", url: "" }],
  });
  await useGitHubStore.getState().detectRemotes();
  render(<GitHubStatusButton tabIndex={0} />);
  expect(
    screen.getByRole("button", {
      name: "GitHub: @octocat, linked to acme/shop",
    }),
  ).toBeInTheDocument();
  expect(useToastStore.getState().toasts).toEqual([]);
});
