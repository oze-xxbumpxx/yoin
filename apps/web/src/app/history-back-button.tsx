import type { ReactNode } from "react";
import { useNavigate, useNavigationType } from "react-router";
import type { NavigationType } from "react-router";
import { BackButton } from "../components/ui/back-button";

function readVoidHistoryIndex() {
  if (typeof window === "undefined") return null;
  const state: unknown = window.history.state;
  if (state === null || typeof state !== "object" || !("yoinHistoryIndex" in state)) return null;
  return typeof state.yoinHistoryIndex === "number" && Number.isInteger(state.yoinHistoryIndex) ? state.yoinHistoryIndex : null;
}

export function canReturnWithHistory(navigationType: NavigationType) {
  const historyIndex = readVoidHistoryIndex();
  if (historyIndex !== null) return historyIndex > 0;
  return navigationType !== "POP";
}

export function HistoryBackButton({ label = "戻る", fallback, fallbackState = null, replaceFallback = false, className, children }: {
  label?: string;
  fallback: string;
  fallbackState?: unknown;
  replaceFallback?: boolean;
  className?: string;
  children?: ReactNode;
}) {
  const navigate = useNavigate();
  const navigationType = useNavigationType();

  function goBack() {
    if (canReturnWithHistory(navigationType)) void navigate(-1);
    else void navigate(fallback, { state: fallbackState, replace: replaceFallback });
  }

  return (
    <BackButton label={label} className={className} onClick={goBack}>
      {children ?? <span aria-hidden="true" className="-mt-0.5 text-[26px] leading-none">‹</span>}
    </BackButton>
  );
}
