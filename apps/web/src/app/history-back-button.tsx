import type { ReactNode } from "react";
import { useNavigate, useNavigationType } from "react-router";
import type { NavigationType } from "react-router";
import { BackButton } from "../components/ui/back-button";

function hasVoidHistoryEntry() {
  if (typeof window === "undefined") return false;
  const state: unknown = window.history.state;
  if (state === null || typeof state !== "object" || !("yoinHistoryIndex" in state)) return false;
  return typeof state.yoinHistoryIndex === "number" && state.yoinHistoryIndex > 0;
}

export function canReturnWithHistory(navigationType: NavigationType) {
  return navigationType !== "POP" || hasVoidHistoryEntry();
}

export function HistoryBackButton({ label = "戻る", fallback, fallbackState = null, className, children }: {
  label?: string;
  fallback: string;
  fallbackState?: unknown;
  className?: string;
  children?: ReactNode;
}) {
  const navigate = useNavigate();
  const navigationType = useNavigationType();

  function goBack() {
    if (canReturnWithHistory(navigationType)) void navigate(-1);
    else void navigate(fallback, { state: fallbackState });
  }

  return (
    <BackButton label={label} className={className} onClick={goBack}>
      {children ?? <span aria-hidden="true" className="-mt-0.5 text-[26px] leading-none">‹</span>}
    </BackButton>
  );
}
