import { getNavigationActor } from "@/framework/layout/navigation/context";
import { useToastStore } from "@/framework/stores/toast";
import { useGitOpsStore } from "../../../core/stores/domain/git-ops";
import {
  fireEvent,
  render,
  screen,
  waitFor,
} from "../../../core/test-utils/render";

const mockCommands = vi.hoisted(() => ({
  gitInit: vi.fn(),
  writeInitFiles: vi.fn(),
  openRepository: vi.fn(),
  getStagingStatus: vi.fn(),
  getGitignoreTemplate: vi.fn(),
  stageAll: vi.fn(),
  stageFiles: vi.fn(),
  createCommit: vi.fn(),
}));

vi.mock("../../../bindings", () => ({ commands: mockCommands }));

import { useInitRepoStore } from "../store";
import { InitRepoForm } from "./InitRepoForm";

const ok = (data: unknown = null) => ({ status: "ok", data });

const initialize = () =>
  fireEvent.click(
    screen.getByRole("button", { name: "Initialize Repository" }),
  );

describe("InitRepoForm", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    for (const command of Object.values(mockCommands)) {
      command.mockResolvedValue(ok());
    }
    mockCommands.openRepository.mockResolvedValue(ok({ repoPath: "/tmp/new" }));
    mockCommands.getStagingStatus.mockResolvedValue(
      ok({ staged: [], unstaged: [], untracked: [] }),
    );
    useInitRepoStore.getState().reset();
    useInitRepoStore.setState({
      directoryPath: "/tmp/new",
      readmeEnabled: true,
      readmeName: "new",
      selectedTemplates: ["Node"],
      templateContents: { Node: "node_modules/" },
    });
  });

  it("creates the initial commit only once the repository is open", async () => {
    let finishOpening = () => {};
    const onComplete = vi.fn(
      () => new Promise<void>((resolve) => (finishOpening = resolve)),
    );
    render(<InitRepoForm onComplete={onComplete} />);
    initialize();

    await waitFor(() => expect(onComplete).toHaveBeenCalled());
    await new Promise((resolve) => setTimeout(resolve));
    expect(mockCommands.createCommit).not.toHaveBeenCalled();

    finishOpening();
    await waitFor(() =>
      expect(mockCommands.createCommit).toHaveBeenCalledWith(
        "Initial commit",
        false,
      ),
    );
  });

  it("commits the generated files only, not everything in the folder", async () => {
    render(<InitRepoForm onComplete={vi.fn()} />);
    initialize();

    await waitFor(() => expect(mockCommands.createCommit).toHaveBeenCalled());
    expect(mockCommands.stageAll).not.toHaveBeenCalled();
    expect(mockCommands.stageFiles).toHaveBeenCalledWith([
      ".gitignore",
      "README.md",
    ]);
  });

  it("says why the initial commit could not be created", async () => {
    mockCommands.createCommit.mockResolvedValue({
      status: "error",
      error: { type: "OperationFailed", message: "user.email is not set" },
    });
    render(<InitRepoForm onComplete={vi.fn()} />);
    initialize();

    await waitFor(() =>
      expect(useToastStore.getState().toasts.map((t) => t.message)).toEqual([
        "The initial commit was not created: user.email is not set",
      ]),
    );
  });

  it("does not overwrite a README.md that is already in the folder", async () => {
    mockCommands.getStagingStatus.mockResolvedValue(
      ok({
        staged: [],
        unstaged: [],
        untracked: [{ path: "Readme.md", status: "untracked" }],
      }),
    );
    render(<InitRepoForm onComplete={vi.fn()} />);
    initialize();

    await waitFor(() => expect(mockCommands.createCommit).toHaveBeenCalled());
    const [, written] = mockCommands.writeInitFiles.mock.calls[0];
    expect(written.map((f: { filename: string }) => f.filename)).toEqual([
      ".gitignore",
    ]);
  });

  it("loads a template that the preview has not loaded yet", async () => {
    useInitRepoStore.setState({ templateContents: {}, readmeEnabled: false });
    mockCommands.getGitignoreTemplate.mockResolvedValue(
      ok({ name: "Node", content: "node_modules/", source: "bundled" }),
    );
    render(<InitRepoForm onComplete={vi.fn()} />);
    initialize();

    await waitFor(() => expect(mockCommands.writeInitFiles).toHaveBeenCalled());
    expect(mockCommands.writeInitFiles.mock.calls[0][1][0].content).toContain(
      "node_modules/",
    );
  });

  it("does not initialize without a template it cannot load", async () => {
    useInitRepoStore.setState({ templateContents: {} });
    mockCommands.getGitignoreTemplate.mockResolvedValue({
      status: "error",
      error: { type: "OperationFailed", message: "Template not found" },
    });
    render(<InitRepoForm onComplete={vi.fn()} />);
    initialize();

    expect(await screen.findByText(/Template not found/)).toBeInTheDocument();
    expect(mockCommands.gitInit).not.toHaveBeenCalled();
  });

  it("leaves the wizard once the repository opened from the command is ready", async () => {
    getNavigationActor().send({
      type: "PUSH_BLADE",
      bladeType: "init-repo",
      title: "Initialize Repository",
      props: { directoryPath: "/tmp/new" },
    });
    render(<InitRepoForm />);
    initialize();

    await waitFor(() =>
      expect(
        getNavigationActor().getSnapshot().context.bladeStack,
      ).toHaveLength(1),
    );
    expect(mockCommands.openRepository).toHaveBeenCalledWith("/tmp/new");
  });

  it("writes nothing when the user stays on the open repository", async () => {
    // The files would go into the repository that is still open.
    const openRepository = vi.fn().mockResolvedValue(false);
    const original = useGitOpsStore.getState().openRepository;
    useGitOpsStore.setState({ openRepository });
    render(<InitRepoForm />);
    initialize();
    expect(await screen.findByText(/is not open yet/)).toBeInTheDocument();
    expect(mockCommands.writeInitFiles).not.toHaveBeenCalled();
    expect(mockCommands.createCommit).not.toHaveBeenCalled();

    openRepository.mockResolvedValue(true);
    initialize();
    await waitFor(() => expect(mockCommands.writeInitFiles).toHaveBeenCalled());
    expect(mockCommands.gitInit).toHaveBeenCalledTimes(1);
    useGitOpsStore.setState({ openRepository: original });
  });
});
