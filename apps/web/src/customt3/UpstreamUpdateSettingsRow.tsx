import { useAtomValue } from "@effect/atom-react";
import { useNavigate } from "@tanstack/react-router";
import { thrownErrorMessage } from "@t3tools/client-runtime/errors";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import { AuthOrchestrationOperateScope, AuthSourceControlWriteScope } from "@t3tools/contracts";
import { resolveProjectSettings } from "@t3tools/shared/projectSettings";
import { resolveNewThreadModelSelection } from "@t3tools/shared/usageLimits";
import { T, useGT } from "gt-react";
import { useEffect, useState } from "react";

import { SettingsRow } from "../components/settings/settingsLayout";
import { Button } from "../components/ui/button";
import { toastManager } from "../components/ui/toast";
import { m } from "../i18n/messages";
import { newMessageId, newThreadId } from "../lib/utils";
import { resolveProjectDefaultProviderModelSelection } from "../providerInstances";
import { useProjects } from "../state/entities";
import { usePrimaryEnvironmentId } from "../state/environments";
import { environmentServerConfigsAtom } from "../state/server";
import { useEnvironmentScope } from "../state/session";
import { threadEnvironment } from "../state/threads";
import { useOrchestrationCommand } from "../state/use-orchestration-command";
import { buildThreadRouteParams } from "../threadRoutes";
import { DEFAULT_INTERACTION_MODE } from "../types";
import { checkUpstreamStable, upstreamMergePrompt, type UpstreamStable } from "./upstreamUpdates";

export function UpstreamUpdateSettingsRow() {
  const gt = useGT();
  const navigate = useNavigate();
  const primaryEnvironmentId = usePrimaryEnvironmentId();
  const projects = useProjects();
  const project = projects.find(
    (candidate) =>
      candidate.environmentId === primaryEnvironmentId &&
      candidate.repositoryIdentity?.canonicalKey.toLowerCase() === "github.com/voidlesh/voidcode" &&
      candidate.repositoryIdentity.locator.remoteName === "origin",
  );
  const environmentId = project?.environmentId ?? null;
  const canOperate = useEnvironmentScope(environmentId, AuthOrchestrationOperateScope);
  const canWrite = useEnvironmentScope(environmentId, AuthSourceControlWriteScope);
  const configurations = useAtomValue(environmentServerConfigsAtom);
  const config = environmentId === null ? undefined : configurations.get(environmentId);
  const startTurn = useOrchestrationCommand(threadEnvironment.startTurn, { reportFailure: false });
  const [starting, setStarting] = useState(false);
  const [check, setCheck] = useState(0);
  const [result, setResult] = useState<{ check: number; release: UpstreamStable | null } | null>(
    null,
  );
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- fetch the public GitHub comparison while this settings row is open
  useEffect(() => {
    const lifetime = new AbortController();
    const signal = AbortSignal.any([lifetime.signal, AbortSignal.timeout(15_000)]);
    void checkUpstreamStable(signal).then(
      (release) => {
        if (!lifetime.signal.aborted) setResult({ check, release });
      },
      () => {
        if (!lifetime.signal.aborted) setResult({ check, release: null });
      },
    );
    return () => lifetime.abort();
  }, [check]);

  const startMerge = async (release: UpstreamStable) => {
    if (!project || !config || !canOperate || !canWrite || starting || release.missingCommits === 0)
      return;
    const requestedAt = new Date();
    const settings = resolveProjectSettings(config.settings, project.id, project).settings;
    const { selection: modelSelection } = resolveNewThreadModelSelection({
      defaultSelection:
        settings.defaultModelSelection ??
        resolveProjectDefaultProviderModelSelection(config.providers, config.settings, project.id),
      fallbackSelection: config.settings.fallbackModelSelection ?? null,
      providers: config.providers,
      projectId: project.id,
      settings: config.settings,
      now: requestedAt.getTime(),
    });
    if (!modelSelection) {
      toastManager.add({ type: "error", title: gt`Set up an agent before starting the merge.` });
      return;
    }

    setStarting(true);
    try {
      const threadId = newThreadId();
      const title = gt`Merge T3 Code ${{ release: release.tag }} into VoidCode`;
      const context = {
        modelSelection,
        runtimeMode: settings.defaultRuntimeMode,
        interactionMode: DEFAULT_INTERACTION_MODE,
      };
      const result = await startTurn({
        environmentId: project.environmentId,
        input: {
          ...context,
          threadId,
          titleSeed: title,
          message: {
            messageId: newMessageId(),
            role: "user",
            text: upstreamMergePrompt(release),
            attachments: [],
          },
          bootstrap: {
            createThread: {
              ...context,
              projectId: project.id,
              title,
              branch: "main",
              worktreePath: null,
              createdAt: requestedAt.toISOString(),
            },
            prepareWorktree: {
              projectCwd: project.workspaceRoot,
              baseBranch: "main",
              startFromOrigin: true,
              requireWorktree: true,
            },
          },
        },
      });
      if (result._tag === "Failure") throw squashAtomCommandFailure(result);

      await navigate({
        to: "/$environmentId/$threadId",
        params: buildThreadRouteParams(scopeThreadRef(project.environmentId, threadId)),
      });
    } catch (error) {
      toastManager.add({
        type: "error",
        title: gt`Could not start the merge thread`,
        description: thrownErrorMessage(error, m) ?? gt`Try again.`,
      });
    } finally {
      setStarting(false);
    }
  };

  const checking = result?.check !== check;
  const release = checking ? null : result?.release;
  const canStart = Boolean(project && config && canOperate && canWrite);
  const status = checking ? (
    <T>Checking the latest stable release of the original T3 Code.</T>
  ) : !release ? (
    <T>Could not compare the original release with VoidCode. Try checking again.</T>
  ) : release.missingCommits > 0 ? (
    <>
      {gt`${{ count: release.missingCommits }} upstream commits are missing from VoidCode main.`}{" "}
      <a
        className="underline underline-offset-2"
        href={`https://github.com/pingdotgg/t3code/compare/Voidlesh:main...pingdotgg:${release.sha}`}
        target="_blank"
        rel="noreferrer"
      >
        {release.tag}
      </a>
      {project ? (
        <span className="block">{gt`Merge workspace: ${{ path: project.workspaceRoot }}`}</span>
      ) : (
        <span className="block">
          <T>Add your VoidCode checkout as a project on this machine to start a merge.</T>
        </span>
      )}
      {project && !canStart ? (
        <span className="block">
          <T>The project needs an active connection with access to run agents and edit Git.</T>
        </span>
      ) : null}
    </>
  ) : (
    gt`VoidCode main already includes ${{ release: release.tag }}.`
  );

  return (
    <SettingsRow
      id="voidcode-upstream"
      title={<T>Original T3 Code updates</T>}
      description={<span role="status">{status}</span>}
      control={
        <div className="flex flex-wrap justify-end gap-2">
          <Button
            size="sm"
            variant="outline"
            disabled={checking || starting}
            onClick={() => setCheck(check + 1)}
          >
            <T>Check original</T>
          </Button>
          {release && release.missingCommits > 0 ? (
            <Button
              size="sm"
              disabled={!canStart || starting}
              onClick={() => void startMerge(release)}
            >
              {starting ? <T>Starting merge…</T> : <T>Start merge thread</T>}
            </Button>
          ) : null}
        </div>
      }
    />
  );
}
