import { useGT } from "gt-react-native";
import { tryOpenExternalUrl } from "../../lib/openExternalUrl";
import Animated, { FadeIn, FadeOut, ReduceMotion } from "react-native-reanimated";
import { Toast } from "../../components/ui/Toast";
import { useBarInset } from "../../components/ui/useBarInset";
import { MOBILE_MOTION } from "../../lib/designTokens";
import type { VcsHookFailure } from "@t3tools/client-runtime/state/vcs";
import type { GitActionProgress } from "../../state/use-vcs-action-state";

export function GitActionProgressOverlay(props: {
  readonly progress: GitActionProgress;
  readonly onDismiss: () => void;
  readonly onOpenPullRequest?: (url: string) => Promise<boolean>;
  /** Hands a commit or push that a hook refused to the thread's agent. */
  readonly onFixHookFailure?: (failure: VcsHookFailure) => void;
}) {
  const gt = useGT();
  const { progress, onDismiss } = props;
  const openPullRequest = props.onOpenPullRequest;
  const top = useBarInset() + 8;
  const handlePress = () => {
    if (progress.prUrl) {
      void (openPullRequest
        ? openPullRequest(progress.prUrl)
        : tryOpenExternalUrl(progress.prUrl, "pull-request"));
      return;
    }
  };

  if (progress.phase === "idle") {
    return null;
  }
  const { hookFailure } = progress;
  const fixHookFailure = props.onFixHookFailure;

  return (
    <Animated.View
      entering={FadeIn.duration(MOBILE_MOTION.enter).reduceMotion(ReduceMotion.System)}
      exiting={FadeOut.duration(MOBILE_MOTION.exit).reduceMotion(ReduceMotion.System)}
      className="absolute inset-x-3 z-[100]"
      style={{ top }}
      pointerEvents="box-none"
      onAccessibilityEscape={onDismiss}
    >
      <Toast
        singleLine
        message={progress.label ?? gt`Source control`}
        description={progress.description ?? undefined}
        tone={
          progress.phase === "error"
            ? "danger"
            : progress.phase === "success"
              ? "success"
              : "default"
        }
        busy={progress.phase === "running"}
        action={
          progress.prUrl
            ? {
                label: gt({ context: "verb, opens the pull request" })`View`,
                onPress: handlePress,
              }
            : hookFailure && fixHookFailure
              ? { label: gt`Fix in this thread`, onPress: () => fixHookFailure(hookFailure) }
              : undefined
        }
      />
    </Animated.View>
  );
}
