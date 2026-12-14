/** Tests for the Changes tab: init offer, commit, Write with Claude, file rows. */
import { fireEvent, render as rtlRender, screen } from "@testing-library/react";
import { beforeEach, expect, test, vi } from "vitest";
import type { GitStatus, Session } from "../../lib/api";

vi.mock("../terminals/registry", () => ({
  terminals: { subscribe: () => () => {}, isRunning: () => false },
}));
const { useApp, initialState } = await import("../../stores/app");
const { TooltipProvider } = await import("../../components/ui/tooltip");
const { ChangesTab } = await import("./ChangesTab");
const { ChangedFiles } = await import("./ChangedFiles");

const render = (ui: React.ReactElement) => rtlRender(<TooltipProvider>{ui}</TooltipProvider>);
const status = (extra: Partial<GitStatus> = {}): GitStatus => ({
  branch: "main",
  upstream: "origin/main",
  ahead: 0,
  behind: 0,
  hasCommits: true,
  files: [],
  merging: null,
  base: null,
  ...extra,
});
const session: Session = {
  id: "s1",
  projectId: "p1",
  accountId: "a1",
  client: "claude",
  title: "t",
  model: null,
  mode: "chat",
  worktreePath: null,
  branch: null,
  cliSessionId: null,
  status: "stopped",
  createdAt: 1,
  effort: null,
  permissionMode: null,
  originDevice: null,
  handedTo: null,
  lastActivityAt: null,
};
let calls: unknown[][] = [];

beforeEach(() => {
  calls = [];
  useApp.setState({
    ...initialState,
    refreshGit: async () => {},
    activeProject: "p1",
    sessions: { p1: [session] },
    initGit: async (id) => void calls.push(["init", id]),
    commit: async (target, message) => {
      calls.push(["commit", target, message]);
      return true;
    },
    writeMessage: async (id) => {
      calls.push(["write", id]);
      return "feat: add rows\n\nBody";
    },
  });
});

/** Focuses a pane showing session s1. */
const focusSession = () =>
  useApp.setState({
    layouts: {
      p1: { kind: "single", focus: 0, panes: [{ kind: "session", id: "s1", view: "chat" }] },
    },
  });

test("not a repo shows the init offer", () => {
  useApp.setState({ git: { "p:p1": null } });
  render(<ChangesTab />);
  expect(screen.getByText(/isn't a git repository/)).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Initialize git" }));
  expect(calls).toEqual([["init", "p1"]]);
});

test("commit is disabled without a message or without changes", () => {
  useApp.setState({ git: { "p:p1": status() } });
  const { unmount } = render(<ChangesTab />);
  const box = () => screen.getByLabelText("Commit message");
  const button = () => screen.getByRole("button", { name: "Commit" });
  fireEvent.change(box(), { target: { value: "feat: x" } });
  expect(button()).toBeDisabled(); // no changes
  unmount();
  useApp.setState({
    git: {
      "p:p1": status({ files: [{ path: "a.rs", code: "M", staged: false, unstaged: true }] }),
    },
  });
  render(<ChangesTab />);
  expect(button()).toBeDisabled(); // no message
  fireEvent.change(box(), { target: { value: "feat: x" } });
  fireEvent.click(button());
  expect(calls).toEqual([["commit", { projectId: "p1" }, "feat: x"]]);
});

test("write with Claude fills the message", async () => {
  focusSession();
  useApp.setState({
    git: {
      "s:s1": status({ files: [{ path: "a.rs", code: "M", staged: false, unstaged: true }] }),
    },
  });
  render(<ChangesTab />);
  fireEvent.click(screen.getByRole("button", { name: /Write with Claude/ }));
  expect(await screen.findByDisplayValue(/feat: add rows/)).toBeInTheDocument();
  expect(calls).toEqual([["write", "s1"]]);
});

test("files show name, folder and status letter", () => {
  render(
    <ChangedFiles
      files={[
        { path: "src/a b/é.ts", code: "M", staged: false, unstaged: true },
        { path: "top.md", code: "?", staged: false, unstaged: true },
      ]}
    />,
  );
  expect(screen.getByText("é.ts")).toBeInTheDocument();
  expect(screen.getByText("src/a b")).toBeInTheDocument();
  expect(screen.getByText("M")).toHaveClass("text-primary");
  expect(screen.getByText("?")).toHaveClass("text-green");
});

test("git errors show their text instead of the init offer", () => {
  useApp.setState({ gitOutput: { "p:p1": { code: "git.missing", message: "spawn failed" } } });
  render(<ChangesTab />);
  expect(screen.getByText(/Git isn't installed/)).toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "Initialize git" })).toBeNull();
});

test("Review opens the Review screen, a file row its preview; kept changes rename Commit", () => {
  const openReview = vi.fn(async () => {});
  const openPreview = vi.fn();
  useApp.setState({
    openReview,
    openPreview,
    git: {
      "p:p1": status({
        files: [
          { path: "src/a.rs", code: "M", staged: true, unstaged: false },
          { path: "b.rs", code: "U", staged: true, unstaged: true },
        ],
      }),
    },
  });
  render(<ChangesTab />);
  expect(screen.getByRole("button", { name: "Commit kept changes" })).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Review" }));
  expect(openReview).toHaveBeenLastCalledWith({ projectId: "p1" });
  fireEvent.click(screen.getByText("a.rs"));
  expect(openPreview).toHaveBeenLastCalledWith({ projectId: "p1" }, "src/a.rs");
  // A conflicted file needs the Review screen's conflict view.
  fireEvent.click(screen.getByText("b.rs"));
  expect(openReview).toHaveBeenLastCalledWith({ projectId: "p1" }, "b.rs");
  expect(openPreview).toHaveBeenCalledTimes(1);
});

test("during a merge the tab shows the banner with Resolve and Abort", () => {
  const openReview = vi.fn(async () => {});
  const endMerge = vi.fn(async () => {});
  useApp.setState({
    openReview,
    endMerge,
    git: {
      "p:p1": status({
        merging: "nexum/x",
        files: [{ path: "a.txt", code: "U", staged: true, unstaged: true }],
      }),
    },
  });
  render(<ChangesTab />);
  expect(screen.getByText("Merging nexum/x → main")).toBeInTheDocument();
  expect(screen.getByText("1 file with conflicts")).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Resolve conflicts" }));
  expect(openReview).toHaveBeenCalledWith({ projectId: "p1" });
  fireEvent.click(screen.getByRole("button", { name: "Abort merge" }));
  expect(endMerge).toHaveBeenCalledWith({ projectId: "p1" }, true);
});

test("Pull and merge shows only when the branch is both ahead and behind", () => {
  const pullMerge = vi.fn(async () => {});
  useApp.setState({ pullMerge, git: { "p:p1": status({ ahead: 1, behind: 0 }) } });
  const { unmount } = render(<ChangesTab />);
  expect(screen.queryByRole("button", { name: "Pull and merge" })).toBeNull();
  unmount();
  useApp.setState({ git: { "p:p1": status({ ahead: 1, behind: 2 }) } });
  render(<ChangesTab />);
  fireEvent.click(screen.getByRole("button", { name: "Pull and merge" }));
  expect(pullMerge).toHaveBeenCalledWith({ projectId: "p1" });
});

/** A change, so there is something to ship. */
const changed = [{ path: "a.rs", code: "M", staged: false, unstaged: true }] as GitStatus["files"];
/** Records ship calls; runs every step and returns `url` (null: a step failed after the commit). */
const shipWith = (url: string | null) =>
  useApp.setState({
    ship: async (target, message, pr, onStep) => {
      calls.push(["ship", target, message, pr]);
      onStep("commit");
      onStep("push");
      return url;
    },
  });

test("ship on an empty box only writes the message", async () => {
  focusSession();
  shipWith("");
  useApp.setState({ git: { "s:s1": status({ files: changed }) } });
  render(<ChangesTab />);
  expect(screen.getByText("Writes a message, then commit · push")).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "✦ Ship with Claude" }));
  expect(await screen.findByDisplayValue(/feat: add rows/)).toBeInTheDocument();
  expect(calls).toEqual([["write", "s1"]]);
  // The message is there now: the next click ships it.
  expect(screen.getByRole("button", { name: "Commit & push" })).toBeEnabled();
});

test("ship with a message commits, pushes and opens the worktree's PR", async () => {
  focusSession();
  shipWith("https://github.com/o/r/pull/7");
  useApp.setState({
    sessions: { p1: [{ ...session, worktreePath: "/w", branch: "nexum/x" }] },
    git: { "s:s1": status({ branch: "nexum/x", files: changed }) },
  });
  render(<ChangesTab />);
  expect(screen.getByText("Writes a message, then commit · push · open PR")).toBeInTheDocument();
  fireEvent.change(screen.getByLabelText("Commit message"), { target: { value: "feat: x" } });
  expect(screen.getByText("Edit the message first if you like")).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Commit, push & open PR" }));
  expect(await screen.findByText("Committed and pushed.")).toBeInTheDocument();
  expect(calls).toEqual([["ship", { sessionId: "s1" }, "feat: x", true]]);
  expect(screen.getByLabelText("Commit message")).toHaveValue("");
  // The worktree card shows the link too; the done line has its own.
  expect(screen.getAllByRole("button", { name: "PR open on GitHub" }).length).toBeGreaterThan(0);
});

test("on the base branch in the project folder, ship commits and pushes only", async () => {
  shipWith("");
  useApp.setState({ git: { "p:p1": status({ base: "main", files: changed }) } });
  render(<ChangesTab />);
  expect(screen.getByText("Write a commit message in the box first")).toBeInTheDocument();
  fireEvent.change(screen.getByLabelText("Commit message"), { target: { value: "fix: y" } });
  expect(screen.getByText("main is the base branch: no pull request")).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Commit & push" }));
  expect(await screen.findByText("Committed and pushed.")).toBeInTheDocument();
  expect(calls).toEqual([["ship", { projectId: "p1" }, "fix: y", false]]);
});

test("a project-folder branch other than the base gets the PR step", () => {
  useApp.setState({
    git: { "p:p1": status({ branch: "feature", base: "main", files: changed }) },
  });
  render(<ChangesTab />);
  fireEvent.change(screen.getByLabelText("Commit message"), { target: { value: "feat: z" } });
  expect(screen.getByRole("button", { name: "Commit, push & open PR" })).toBeEnabled();
});

test("a failed step after the commit empties the box and shows no done line", async () => {
  shipWith(null);
  useApp.setState({ git: { "p:p1": status({ files: changed }) } });
  render(<ChangesTab />);
  fireEvent.change(screen.getByLabelText("Commit message"), { target: { value: "fix: y" } });
  fireEvent.click(screen.getByRole("button", { name: "Commit & push" }));
  await screen.findByDisplayValue("");
  expect(screen.queryByText("Committed and pushed.")).toBeNull();
  expect(screen.getByRole("button", { name: "Commit & push" })).toBeDisabled();
});

test("ship is disabled with no changes, while the chat runs and during a merge", () => {
  focusSession();
  const button = () => screen.getByRole("button", { name: "✦ Ship with Claude" });
  useApp.setState({ git: { "s:s1": status() } });
  const { unmount } = render(<ChangesTab />);
  expect(button()).toBeDisabled();
  unmount();
  useApp.setState({
    sessions: { p1: [{ ...session, status: "running" }] },
    git: { "s:s1": status({ files: changed }) },
  });
  const second = render(<ChangesTab />);
  expect(button()).toBeDisabled();
  second.unmount();
  useApp.setState({
    sessions: { p1: [session] },
    git: { "s:s1": status({ merging: "nexum/x", files: changed }) },
  });
  render(<ChangesTab />);
  expect(button()).toBeDisabled();
});
