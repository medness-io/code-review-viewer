export type OnboardingTrack = "desktop" | "mobile";

export type OnboardingStepId =
  | "desktop_tree"
  | "desktop_diff"
  | "mobile_tree"
  | "mobile_diff";

export type OnboardingIconName =
  | "switch"
  | "sidebar"
  | "settings"
  | "next"
  | "hunk"
  | "hint"
  | "comment"
  | "ask"
  | "check"
  | "keyboard";

export interface OnboardingTipRow {
  icon: OnboardingIconName;
  secondIcon?: OnboardingIconName;
  label: string;
  detail: string;
}

export interface OnboardingStep {
  id: OnboardingStepId;
  /** Bump this number whenever you extend or meaningfully update this guide so returning users see the new tips once. */
  version: number;
  track: OnboardingTrack;
  anchor: "sidebar" | "main";
  badge: string;
  title: string;
  items: OnboardingTipRow[];
}

export function getOnboardingSeenKey(step: Pick<OnboardingStep, "id" | "version">): string {
  return `${step.id}@v${step.version}`;
}

export function hasSeenOnboardingStep(
  seen: ReadonlySet<string>,
  step: Pick<OnboardingStep, "id" | "version">
): boolean {
  return seen.has(getOnboardingSeenKey(step));
}

export function hasSeenEarlierOnboardingVersion(
  seen: ReadonlySet<string>,
  step: Pick<OnboardingStep, "id" | "version">
): boolean {
  const currentKey = getOnboardingSeenKey(step);
  if (seen.has(currentKey)) return false;
  const prefix = `${step.id}@v`;
  for (const entry of seen) {
    if (entry === step.id || entry.startsWith(prefix)) return true;
  }
  return false;
}

export const ONBOARDING_STEPS: Record<OnboardingStepId, OnboardingStep> = {
  desktop_tree: {
    id: "desktop_tree",
    version: 1,
    track: "desktop",
    anchor: "sidebar",
    badge: "Quick guide",
    title: "Sidebar & Launcher",
    items: [
      {
        icon: "switch",
        label: "Switch reviews",
        detail: "Click ⇄ in the top-left to return to the Launcher or switch saved reviews.",
      },
      {
        icon: "sidebar",
        label: "Tree ↔ Chapters (t / b)",
        detail: "Toggle repo tree vs. guided chapters, or collapse the sidebar with b.",
      },
      {
        icon: "next",
        label: "Walkthrough (j)",
        detail: "Read chapter overviews, then press j or click Start review to step through files.",
      },
    ],
  },
  desktop_diff: {
    id: "desktop_diff",
    version: 1,
    track: "desktop",
    anchor: "main",
    badge: "Quick guide",
    title: "Reviewing a Diff",
    items: [
      {
        icon: "hunk",
        label: "Jump changes (n / p / ⇧N)",
        detail: "Step hunks with n / p (⇧N skips mechanical noise); ↑ / ↓ moves the line cursor.",
      },
      {
        icon: "hint",
        label: "Focus hints (h / i)",
        detail: "Jump inline review hints with h or toggle callouts with i.",
      },
      {
        icon: "comment",
        secondIcon: "ask",
        label: "Comment (c) & Ask why (a)",
        detail: "Click any line number — or press c to queue feedback, a to ask the agent inline.",
      },
      {
        icon: "check",
        label: "Done (d) & Submit (⇧S)",
        detail: "Press d to mark Done & advance, then ⇧S to send queued comments to chat.",
      },
      {
        icon: "keyboard",
        label: "All shortcuts (?)",
        detail: "Press ? or click the keyboard icon in the top bar anytime to see every shortcut.",
      },
    ],
  },
  mobile_tree: {
    id: "mobile_tree",
    version: 1,
    track: "mobile",
    anchor: "sidebar",
    badge: "Quick guide",
    title: "Mobile Tree & Launcher",
    items: [
      {
        icon: "switch",
        label: "Back to Launcher",
        detail: "Tap ⇄ at the top to switch saved reviews or open another repo.",
      },
      {
        icon: "switch",
        label: "Left / Right hand dock",
        detail: "Tap ⇄ on the bottom dock to move thumb controls to your left or right hand.",
      },
      {
        icon: "next",
        label: "Start reviewing",
        detail: "Tap Review > below to step through chapters and diffs.",
      },
    ],
  },
  mobile_diff: {
    id: "mobile_diff",
    version: 1,
    track: "mobile",
    anchor: "main",
    badge: "Quick guide",
    title: "Mobile Diff Controls",
    items: [
      {
        icon: "hunk",
        label: "Jump changes",
        detail: "Use ▲ / ▼ on the bottom dock to step between hunks.",
      },
      {
        icon: "hint",
        label: "Focus hints",
        detail: "Tap the lightbulb to jump through inline focus notes.",
      },
      {
        icon: "comment",
        secondIcon: "ask",
        label: "Comment & Ask why",
        detail: "Tap a line number or dock buttons to leave feedback or ask the agent.",
      },
      {
        icon: "check",
        label: "Done & Submit",
        detail: "Tap Done to mark reviewed & advance (can optionally sync with Git Stage in Settings), then Submit in the top bar to send comments.",
      },
    ],
  },
};

export interface OnboardingPickerContext {
  enabled: boolean;
  isTouchDevice: boolean;
  isDualPane: boolean;
  sidebarCollapsed: boolean;
  isLauncherOpen: boolean;
  hasOverlayOpen: boolean;
  activeTargetKind: "intro" | "chapter" | "file" | null;
  seenDesktop: ReadonlySet<string>;
  seenMobile: ReadonlySet<string>;
}

export interface ActiveOnboardingStep {
  step: OnboardingStep;
  isUpdated: boolean;
}

export function pickActiveOnboardingStep(
  ctx: OnboardingPickerContext
): ActiveOnboardingStep | null {
  if (!ctx.enabled || ctx.isLauncherOpen || ctx.hasOverlayOpen) return null;

  const pick = (
    step: OnboardingStep,
    seen: ReadonlySet<string>
  ): ActiveOnboardingStep | null => {
    if (hasSeenOnboardingStep(seen, step)) return null;
    return {
      step,
      isUpdated: hasSeenEarlierOnboardingVersion(seen, step),
    };
  };

  if (ctx.isTouchDevice) {
    const seen = ctx.seenMobile;
    if (ctx.activeTargetKind === null) {
      return pick(ONBOARDING_STEPS.mobile_tree, seen);
    }
    if (ctx.activeTargetKind === "file") {
      return pick(ONBOARDING_STEPS.mobile_diff, seen);
    }
    return null;
  }

  const seen = ctx.seenDesktop;
  const sidebarVisible =
    (ctx.isDualPane && !ctx.sidebarCollapsed) ||
    (!ctx.isDualPane && ctx.activeTargetKind === null);
  if (sidebarVisible) {
    const res = pick(ONBOARDING_STEPS.desktop_tree, seen);
    if (res) return res;
  }
  if (ctx.activeTargetKind === "file") {
    return pick(ONBOARDING_STEPS.desktop_diff, seen);
  }
  return null;
}
