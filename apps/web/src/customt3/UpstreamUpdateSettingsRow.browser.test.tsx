import { describe, expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";

import "~/index.css";
import { render } from "../../test/render";
import { UpstreamUpdateSettingsRow } from "./UpstreamUpdateSettingsRow";

const mocks = vi.hoisted(() => ({
  check: vi.fn(),
  start: vi.fn(),
  navigate: vi.fn(),
  projects: [] as unknown[],
}));

vi.mock("./upstreamUpdates", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./upstreamUpdates")>()),
  checkUpstreamStable: mocks.check,
}));
vi.mock("../state/entities", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../state/entities")>()),
  useProjects: () => mocks.projects,
}));
vi.mock("../state/environments", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../state/environments")>()),
  usePrimaryEnvironmentId: () => "local",
}));
vi.mock("../state/session", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../state/session")>()),
  useEnvironmentScope: () => true,
}));
vi.mock("../state/server", async (importOriginal) => {
  const { Atom } = await import("effect/reactivity");
  const { DEFAULT_SERVER_SETTINGS } = await import("@t3tools/contracts");
  return {
    ...(await importOriginal<typeof import("../state/server")>()),
    environmentServerConfigsAtom: Atom.make(
      new Map([
        [
          "local",
          {
            providers: [],
            settings: {
              ...DEFAULT_SERVER_SETTINGS,
              defaultModelSelection: { instanceId: "devReplay", model: "showcase" },
            },
          },
        ],
      ]),
    ),
  };
});
vi.mock("../state/use-orchestration-command", () => ({
  useOrchestrationCommand: () => mocks.start,
}));
vi.mock("@tanstack/react-router", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@tanstack/react-router")>()),
  useNavigate: () => mocks.navigate,
}));

const sha = "c0eed7328db2609e5a535be704e90638aef1c111";

function renderTracker(missingCommits: number) {
  mocks.check.mockResolvedValue({ tag: "v0.1.14", sha, missingCommits });
  return render(<UpstreamUpdateSettingsRow />);
}

describe("Original T3 Code updates", () => {
  it("starts and opens a merge thread in a worktree of the actual fork", async () => {
    mocks.projects = [
      {
        environmentId: "local",
        id: "unrelated",
        workspaceRoot: "C:/Dev/another",
        repositoryIdentity: {
          canonicalKey: "github.com/anyone/other",
          locator: { remoteName: "origin" },
        },
      },
      {
        environmentId: "local",
        id: "voidcode",
        workspaceRoot: "C:/Dev/voidcode",
        repositoryIdentity: {
          canonicalKey: "github.com/voidlesh/voidcode",
          locator: { remoteName: "origin" },
        },
      },
    ];
    mocks.start.mockResolvedValue({ _tag: "Success" });
    await using screen = await renderTracker(7);
    await screen.getByRole("button", { name: "Start merge thread" }).click();

    expect(mocks.start).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        environmentId: "local",
        input: expect.objectContaining({
          message: expect.objectContaining({ text: expect.stringContaining(sha) }),
          bootstrap: expect.objectContaining({
            createThread: expect.objectContaining({ projectId: "voidcode" }),
            prepareWorktree: {
              projectCwd: "C:/Dev/voidcode",
              baseBranch: "main",
              startFromOrigin: true,
              requireWorktree: true,
            },
          }),
        }),
      }),
    );
    await expect.poll(() => mocks.navigate.mock.calls.length).toBe(1);
  });

  it("shows when VoidCode main already contains the release", async () => {
    await using screen = await renderTracker(0);

    await expect
      .element(screen.getByRole("status"))
      .toHaveTextContent("VoidCode main already includes v0.1.14.");
    await expect
      .element(page.getByRole("button", { name: "Start merge thread" }))
      .not.toBeInTheDocument();
  });
});
