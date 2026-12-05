import * as Schema from "effect/Schema";

const api = "https://api.github.com/repos/pingdotgg/t3code";

const stableTag = Schema.String.check(Schema.isPattern(/^v\d+\.\d+\.\d+$/));
const gitCommit = Schema.String.check(Schema.isPattern(/^[a-f0-9]{40}$/));
const releaseSchema = Schema.Struct({ tag_name: stableTag });
const commitSchema = Schema.Struct({ sha: gitCommit });
const comparisonSchema = Schema.Struct({
  ahead_by: Schema.Number.check(Schema.isInt(), Schema.isGreaterThanOrEqualTo(0)),
});

export async function checkUpstreamStable(signal: AbortSignal) {
  const load = async (path: string): Promise<unknown> => {
    const response = await fetch(`${api}/${path}`, { credentials: "omit", signal });
    if (!response.ok) throw new Error(`GitHub returned HTTP ${response.status}.`);
    return response.json();
  };

  const { tag_name: tag } = Schema.decodeUnknownSync(releaseSchema)(await load("releases/latest"));
  const { sha } = Schema.decodeUnknownSync(commitSchema)(await load(`commits/${tag}`));
  // GitHub only returns the file diff on the first comparison page.
  const { ahead_by: missingCommits } = Schema.decodeUnknownSync(comparisonSchema)(
    await load(`compare/Voidlesh:main...pingdotgg:${sha}?per_page=1&page=2`),
  );
  return { tag, sha, missingCommits };
}

export type UpstreamStable = Awaited<ReturnType<typeof checkUpstreamStable>>;

export function upstreamMergePrompt({ tag, sha }: UpstreamStable) {
  return [
    `Merge the official T3 Code stable release ${tag} (${sha}) into VoidCode.`,
    "Work in this thread's isolated worktree based on Voidlesh/voidcode origin/main. Verify the repository, the clean worktree and the base before changing files. Stop and report if any check fails.",
    `Fetch refs/tags/${tag} from https://github.com/pingdotgg/t3code.git with --no-tags into FETCH_HEAD. Verify that FETCH_HEAD^{commit} resolves to ${sha}. Stop on a mismatch. Merge that commit with a merge commit, unless it is already an ancestor.`,
    "Inspect the three-way diff and preserve all fork behavior, including the VoidCode update feed and this upstream tracker, Discord presence, Claude look, progress display, pinned panels, appearance options, and project creation from chats without a project. Preserve compatibility with the original mobile app. Keep upstream changes where compatible and port fork changes across upstream refactors.",
    "Run the affected checks from AGENTS.md and report the merge, preservation checks, and any remaining blockers. Keep the result on this worktree branch for review. Do not push, publish an installer, change main, or restart the running app.",
  ].join("\n\n");
}
