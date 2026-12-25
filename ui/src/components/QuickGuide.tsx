import React, { useCallback, useMemo, useState } from "react";
import type { App as McpApp } from "@modelcontextprotocol/ext-apps";
import {
  IconAsk,
  IconCheck,
  IconChevronDown,
  IconChevronRight,
  IconComment,
  IconHint,
  IconKeyboard,
  IconSettings,
  IconSidebarLeft,
  IconSwitch,
} from "./Icons";
import {
  getOnboardingSeenKey,
  ONBOARDING_STEPS,
  pickActiveOnboardingStep,
  type ActiveOnboardingStep,
  type OnboardingIconName,
  type OnboardingPickerContext,
  type OnboardingStepId,
} from "../onboarding";
import type { ViewerSettings } from "../types";

export type QuickGuidePlacement = "anchored" | "floating";

interface UseQuickGuideOptions {
  appRef: React.RefObject<McpApp | null>;
  showToast: (message: string) => void;
  context: Omit<OnboardingPickerContext, "enabled" | "seenDesktop" | "seenMobile">;
}

const STORAGE_KEY = "crv_quick_guide_v1";

interface LocalGuideState {
  enabled: boolean;
  seenDesktop: string[];
  seenMobile: string[];
}

function readLocalGuideState(): LocalGuideState | null {
  try {
    if (typeof window === "undefined" || !window.localStorage) return null;
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<LocalGuideState>;
    return {
      enabled: typeof parsed.enabled === "boolean" ? parsed.enabled : true,
      seenDesktop: Array.isArray(parsed.seenDesktop) ? parsed.seenDesktop.map(String) : [],
      seenMobile: Array.isArray(parsed.seenMobile) ? parsed.seenMobile.map(String) : [],
    };
  } catch {
    return null;
  }
}

function writeLocalGuideState(state: LocalGuideState): void {
  try {
    if (typeof window === "undefined" || !window.localStorage) return;
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  } catch {
    // Ignore sandboxed storage restrictions.
  }
}

export function useQuickGuide({ appRef, showToast, context }: UseQuickGuideOptions) {
  const [enabled, setEnabled] = useState<boolean>(() => readLocalGuideState()?.enabled ?? true);
  const [seenDesktop, setSeenDesktop] = useState<Set<string>>(
    () => new Set(readLocalGuideState()?.seenDesktop ?? [])
  );
  const [seenMobile, setSeenMobile] = useState<Set<string>>(
    () => new Set(readLocalGuideState()?.seenMobile ?? [])
  );

  const hydrateFromSettings = useCallback((settings?: ViewerSettings | null) => {
    if (!settings) return;
    const local = readLocalGuideState();
    const hasServerOnboarding =
      typeof settings.onboardingEnabled === "boolean" ||
      Array.isArray(settings.onboardingSeenDesktop) ||
      Array.isArray(settings.onboardingSeenMobile);
    if (!hasServerOnboarding) return;

    const nextEnabled =
      typeof settings.onboardingEnabled === "boolean"
        ? local
          ? settings.onboardingEnabled && local.enabled
          : settings.onboardingEnabled
        : (local?.enabled ?? true);
    const nextDesktop = new Set<string>([
      ...(local?.seenDesktop ?? []),
      ...(Array.isArray(settings.onboardingSeenDesktop) ? settings.onboardingSeenDesktop : []),
    ]);
    const nextMobile = new Set<string>([
      ...(local?.seenMobile ?? []),
      ...(Array.isArray(settings.onboardingSeenMobile) ? settings.onboardingSeenMobile : []),
    ]);

    setEnabled(nextEnabled);
    setSeenDesktop(nextDesktop);
    setSeenMobile(nextMobile);
    writeLocalGuideState({
      enabled: nextEnabled,
      seenDesktop: [...nextDesktop],
      seenMobile: [...nextMobile],
    });
  }, []);

  const persistSettings = useCallback(
    async (partial: Partial<ViewerSettings>) => {
      const app = appRef.current;
      if (!app) return;
      try {
        await app.callServerTool({
          name: "save_settings",
          arguments: { settings: partial },
        });
      } catch {
        // Non-fatal persistence error; localStorage + optimistic state remain active.
      }
    },
    [appRef]
  );

  const markSeen = useCallback(
    async (stepId: OnboardingStepId) => {
      const step = ONBOARDING_STEPS[stepId];
      if (!step) return;
      const seenKey = getOnboardingSeenKey(step);
      const isMobileStep = step.track === "mobile";
      const prefix = `${step.id}@v`;
      const updateSet = (cur: ReadonlySet<string>): Set<string> => {
        const next = new Set<string>();
        for (const entry of cur) {
          if (entry !== step.id && !entry.startsWith(prefix)) {
            next.add(entry);
          }
        }
        next.add(seenKey);
        return next;
      };
      if (isMobileStep) {
        if (seenMobile.has(seenKey)) return;
        const nextSet = updateSet(seenMobile);
        setSeenMobile(nextSet);
        writeLocalGuideState({
          enabled,
          seenDesktop: [...seenDesktop],
          seenMobile: [...nextSet],
        });
        await persistSettings({ onboardingSeenMobile: [...nextSet] });
      } else {
        if (seenDesktop.has(seenKey)) return;
        const nextSet = updateSet(seenDesktop);
        setSeenDesktop(nextSet);
        writeLocalGuideState({
          enabled,
          seenDesktop: [...nextSet],
          seenMobile: [...seenMobile],
        });
        await persistSettings({ onboardingSeenDesktop: [...nextSet] });
      }
    },
    [enabled, persistSettings, seenDesktop, seenMobile]
  );

  const toggleEnabled = useCallback(async () => {
    const nextVal = !enabled;
    setEnabled(nextVal);
    writeLocalGuideState({
      enabled: nextVal,
      seenDesktop: [...seenDesktop],
      seenMobile: [...seenMobile],
    });
    showToast(nextVal ? "Quick guides: ON" : "Quick guides: OFF");
    await persistSettings({ onboardingEnabled: nextVal });
  }, [enabled, persistSettings, seenDesktop, seenMobile, showToast]);

  const resetTips = useCallback(async () => {
    setEnabled(true);
    setSeenDesktop(new Set());
    setSeenMobile(new Set());
    writeLocalGuideState({
      enabled: true,
      seenDesktop: [],
      seenMobile: [],
    });
    showToast("Quick guides reset.");
    await persistSettings({
      onboardingEnabled: true,
      onboardingSeenDesktop: [],
      onboardingSeenMobile: [],
    });
  }, [persistSettings, showToast]);

  const activeStep = useMemo(
    () =>
      pickActiveOnboardingStep({
        ...context,
        enabled,
        seenDesktop,
        seenMobile,
      }),
    [context, enabled, seenDesktop, seenMobile]
  );

  return {
    enabled,
    activeStep,
    hydrateFromSettings,
    markSeen,
    toggleEnabled,
    resetTips,
  };
}

function renderTipIcon(name: OnboardingIconName) {
  switch (name) {
    case "switch":
      return <IconSwitch size={13} />;
    case "sidebar":
      return <IconSidebarLeft size={13} />;
    case "settings":
      return <IconSettings size={13} />;
    case "next":
      return <IconChevronRight size={13} />;
    case "hunk":
      return <IconChevronDown size={13} />;
    case "hint":
      return <IconHint size={13} />;
    case "comment":
      return <IconComment size={13} />;
    case "ask":
      return <IconAsk size={13} />;
    case "check":
      return <IconCheck size={13} />;
    case "keyboard":
      return <IconKeyboard size={13} />;
  }
}

interface QuickGuideCardProps {
  active: ActiveOnboardingStep | null;
  placement: QuickGuidePlacement;
  withMobileDockOffset?: boolean;
  onDismiss: (stepId: OnboardingStepId) => void;
  onDisableAll: () => void;
}

export function QuickGuideCard({
  active,
  placement,
  withMobileDockOffset = false,
  onDismiss,
  onDisableAll,
}: QuickGuideCardProps) {
  if (!active) return null;
  const { step, isUpdated } = active;
  const expectedAnchor = placement === "anchored" ? "sidebar" : "main";
  if (step.anchor !== expectedAnchor) return null;

  return (
    <aside
      className={`quick-guide-card quick-guide-${placement}${
        placement === "floating" && withMobileDockOffset
          ? " quick-guide-mobile-offset"
          : ""
      }`}
      role="status"
      aria-live="polite"
    >
      <div className="quick-guide-header">
        <span className="quick-guide-badge">
          {isUpdated ? "Updated guide" : step.badge}
        </span>
        <strong className="quick-guide-title">{step.title}</strong>
      </div>
      <ul className="quick-guide-list">
        {step.items.map((item, idx) => (
          <li key={idx} className="quick-guide-item">
            <span className="quick-guide-icon" aria-hidden="true">
              {renderTipIcon(item.icon)}
              {item.secondIcon && renderTipIcon(item.secondIcon)}
            </span>
            <div className="quick-guide-text">
              <strong className="quick-guide-label">{item.label}</strong>{" "}
              <span className="quick-guide-detail">{item.detail}</span>
            </div>
          </li>
        ))}
      </ul>
      <div className="quick-guide-actions">
        <button
          type="button"
          className="btn btn-primary quick-guide-btn"
          onClick={() => onDismiss(step.id)}
        >
          Got it
        </button>
        <button
          type="button"
          className="btn quick-guide-btn"
          onClick={onDisableAll}
        >
          Hide tips
        </button>
      </div>
    </aside>
  );
}

interface QuickGuideSettingsProps {
  enabled: boolean;
  onToggle: () => void;
  onReset: () => void;
}

export function QuickGuideSettings({
  enabled,
  onToggle,
  onReset,
}: QuickGuideSettingsProps) {
  return (
    <>
      <div
        className="setting-row"
        role="switch"
        aria-checked={enabled}
        tabIndex={0}
        onClick={onToggle}
        onKeyDown={(e) => {
          if (e.key === "Enter" || e.key === " ") {
            e.preventDefault();
            e.stopPropagation();
            onToggle();
          }
        }}
      >
        <div style={{ minWidth: 0 }}>
          <div className="file-name">Show quick guides</div>
          <p className="subtitle" style={{ marginTop: 2 }}>
            Display compact per-screen guides (tracked separately for desktop &amp; mobile).
          </p>
        </div>
        <div className={`switch-track ${enabled ? "switch-track-on" : ""}`}>
          <div className="switch-thumb" />
        </div>
      </div>
      <div className="row-between" style={{ paddingTop: 4 }}>
        <span className="subtitle">Replay quick guides from the start</span>
        <button type="button" className="btn btn-subtle" onClick={onReset}>
          Reset guides
        </button>
      </div>
    </>
  );
}
