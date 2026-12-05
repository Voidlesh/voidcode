import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import { checkUpstreamStable, upstreamMergePrompt } from "./upstreamUpdates";

const sha = "c0eed7328db2609e5a535be704e90638aef1c111";

afterEach(() => vi.unstubAllGlobals());

describe("VoidCode upstream releases", () => {
  it("uses the git comparison even when the fork and original share a version number", async () => {
    const fetch = vi
      .fn()
      .mockResolvedValueOnce(Response.json({ tag_name: "v0.1.14" }))
      .mockResolvedValueOnce(Response.json({ sha }))
      .mockResolvedValueOnce(Response.json({ ahead_by: 7, behind_by: 19 }));
    vi.stubGlobal("fetch", fetch);
    const signal = new AbortController().signal;

    await expect(checkUpstreamStable(signal)).resolves.toEqual({
      tag: "v0.1.14",
      sha,
      missingCommits: 7,
    });
    expect(fetch).toHaveBeenLastCalledWith(
      `https://api.github.com/repos/pingdotgg/t3code/compare/Voidlesh:main...pingdotgg:${sha}?per_page=1&page=2`,
      { credentials: "omit", signal },
    );
  });

  it("reports when main already includes the upstream release", async () => {
    vi.stubGlobal(
      "fetch",
      vi
        .fn()
        .mockResolvedValueOnce(Response.json({ tag_name: "v0.1.14" }))
        .mockResolvedValueOnce(Response.json({ sha }))
        .mockResolvedValueOnce(Response.json({ ahead_by: 0, behind_by: 19 })),
    );
    await expect(checkUpstreamStable(AbortSignal.timeout(1_000))).resolves.toMatchObject({
      missingCommits: 0,
    });
  });

  it("does not use a prerelease or arbitrary GitHub content as a merge ref", async () => {
    const fetch = vi.fn().mockResolvedValue(Response.json({ tag_name: "v0.1.14-nightly.5772" }));
    vi.stubGlobal("fetch", fetch);

    await expect(checkUpstreamStable(AbortSignal.timeout(1_000))).rejects.toThrow();
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it("pins the agent to the inspected tag and commit in its worktree", () => {
    const prompt = upstreamMergePrompt({ tag: "v0.1.14", sha, missingCommits: 7 });

    expect(prompt).toContain("refs/tags/v0.1.14");
    expect(prompt).toContain(`FETCH_HEAD^{commit} resolves to ${sha}`);
    expect(prompt).toContain("isolated worktree");
    expect(prompt).toContain("Do not push");
  });
});
