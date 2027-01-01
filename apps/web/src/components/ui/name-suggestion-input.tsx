import { useEffect, useRef, useState } from "react";
import type { KeyboardEvent } from "react";

export type NameSuggestionItem = {
  id: string;
  name: string;
  detail?: string | null;
};

export function normalizePickedName(name: string) {
  return name.normalize("NFKC").toLowerCase().replace(/\s+/gu, "");
}

export function exactNameMatches<T extends { name: string }>(
  items: T[],
  value: string,
) {
  const key = normalizePickedName(value.trim());
  if (key === "") return [];
  return items.filter((item) => normalizePickedName(item.name) === key);
}

export function duplicatedNameKeys(items: { name: string }[]) {
  const counts = new Map<string, number>();
  for (const item of items) {
    const key = normalizePickedName(item.name);
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  return new Set(
    Array.from(counts.entries())
      .filter(([, count]) => count > 1)
      .map(([key]) => key),
  );
}

function filterSuggestions<T extends NameSuggestionItem>(
  items: T[],
  value: string,
) {
  const key = normalizePickedName(value.trim());
  if (key === "") return items;
  return items.filter((item) => normalizePickedName(item.name).includes(key));
}

export function NameSuggestionInput({
  id,
  label,
  hideLabel = false,
  value,
  placeholder,
  maxLength,
  disabled = false,
  invalid = false,
  describedBy,
  inputClassName,
  labelClassName,
  suggestions,
  suggestionBadge = "登録済み",
  showCreate,
  onValueChange,
  onSelect,
  onCommitText,
  commitOnBlur = false,
  commitOnEnter = false,
}: {
  id: string;
  label: string;
  hideLabel?: boolean;
  value: string;
  placeholder?: string;
  maxLength?: number;
  disabled?: boolean;
  invalid?: boolean;
  describedBy?: string;
  inputClassName: string;
  labelClassName?: string;
  suggestions: NameSuggestionItem[];
  suggestionBadge?: string;
  showCreate: boolean;
  onValueChange: (value: string) => void;
  onSelect: (item: NameSuggestionItem) => void;
  onCommitText?: (name: string) => void;
  commitOnBlur?: boolean;
  commitOnEnter?: boolean;
}) {
  const inputRef = useRef<HTMLInputElement | null>(null);
  const composing = useRef(false);
  const pointerDown = useRef(false);
  const pendingBlur = useRef<(() => void) | null>(null);
  const blurTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [open, setOpen] = useState(false);
  const [activeIndex, setActiveIndex] = useState<number | null>(null);
  const [showAllSuggestions, setShowAllSuggestions] = useState(true);
  const listboxId = `${id}-listbox`;
  const trimmed = value.trim();
  const filtered = filterSuggestions(suggestions, showAllSuggestions ? "" : value);
  const createVisible = showCreate && trimmed !== "";
  const optionCount = filtered.length + (createVisible ? 1 : 0);
  const expanded = open && !disabled && optionCount > 0;

  useEffect(() => {
    const startPointer = () => {
      pointerDown.current = true;
    };
    const finishPointer = () => {
      pointerDown.current = false;
      const pending = pendingBlur.current;
      if (pending !== null) {
        pendingBlur.current = null;
        blurTimer.current = setTimeout(() => {
          blurTimer.current = null;
          pending();
        }, 0);
      }
    };
    document.addEventListener("pointerdown", startPointer, true);
    document.addEventListener("click", finishPointer, true);
    document.addEventListener("pointercancel", finishPointer, true);
    return () => {
      document.removeEventListener("pointerdown", startPointer, true);
      document.removeEventListener("click", finishPointer, true);
      document.removeEventListener("pointercancel", finishPointer, true);
      if (blurTimer.current !== null) clearTimeout(blurTimer.current);
    };
  }, []);

  useEffect(() => {
    if (activeIndex !== null && activeIndex >= optionCount)
      setActiveIndex(null);
  }, [activeIndex, optionCount]);

  useEffect(() => {
    if (!expanded || activeIndex === null) return;
    const option = document.getElementById(`${id}-option-${activeIndex}`);
    if (option !== null && typeof option.scrollIntoView === "function")
      option.scrollIntoView({ block: "nearest" });
  }, [activeIndex, expanded, id]);

  function close() {
    setOpen(false);
    setActiveIndex(null);
  }

  function optionId(index: number) {
    return `${id}-option-${index}`;
  }

  function choose(item: NameSuggestionItem) {
    setShowAllSuggestions(true);
    onSelect(item);
    close();
    inputRef.current?.focus();
  }

  function commitTypedName() {
    if (trimmed !== "") onCommitText?.(trimmed);
    close();
  }

  function finishBlur() {
    if (commitOnBlur && trimmed !== "") onCommitText?.(trimmed);
    close();
  }

  function blur() {
    if (!pointerDown.current) {
      finishBlur();
      return;
    }
    pendingBlur.current = finishBlur;
  }

  function cancelBlurTimer() {
    pendingBlur.current = null;
    if (blurTimer.current !== null) clearTimeout(blurTimer.current);
    blurTimer.current = null;
  }

  function moveActive(direction: -1 | 1) {
    if (optionCount === 0) return;
    setOpen(true);
    setActiveIndex((current) => {
      if (current === null) return direction === 1 ? 0 : optionCount - 1;
      return (current + direction + optionCount) % optionCount;
    });
  }

  function keyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (composing.current || event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) return;
    if (event.key === "ArrowDown") {
      event.preventDefault();
      moveActive(1);
      return;
    }
    if (event.key === "ArrowUp") {
      event.preventDefault();
      moveActive(-1);
      return;
    }
    if (event.key === "Escape") {
      if (expanded) event.preventDefault();
      close();
      return;
    }
    if (event.key !== "Enter") return;
    event.preventDefault();
    if (activeIndex !== null && activeIndex < filtered.length) {
      const item = filtered[activeIndex];
      if (item !== undefined) choose(item);
      return;
    }
    if (activeIndex !== null || createVisible || commitOnEnter)
      commitTypedName();
  }

  return (
    <div>
      <label className={`${labelClassName ?? "block min-w-0"} scroll-mt-3`}>
        <span className={hideLabel ? "sr-only" : undefined}>{label}</span>
        <input
          ref={inputRef}
          id={id}
          role="combobox"
          aria-autocomplete="list"
          aria-expanded={expanded}
          aria-controls={listboxId}
          aria-activedescendant={
            expanded && activeIndex !== null ? optionId(activeIndex) : undefined
          }
          className={inputClassName}
          value={value}
          placeholder={placeholder}
          maxLength={maxLength}
          disabled={disabled}
          aria-invalid={invalid || undefined}
          aria-describedby={describedBy}
          onFocus={(event) => {
            cancelBlurTimer();
            setShowAllSuggestions(true);
            setOpen(true);
            const fieldLabel = event.currentTarget.closest("label");
            if (
              fieldLabel !== null &&
              typeof fieldLabel.scrollIntoView === "function"
            )
              fieldLabel.scrollIntoView({ block: "start" });
          }}
          onClick={() => setOpen(true)}
          onChange={(event) => {
            setShowAllSuggestions(false);
            setOpen(true);
            setActiveIndex(null);
            onValueChange(event.currentTarget.value);
          }}
          onCompositionStart={() => {
            composing.current = true;
          }}
          onCompositionEnd={() => {
            composing.current = false;
          }}
          onKeyDown={keyDown}
          onBlur={blur}
        />
      </label>
      {expanded && (
        <div className="mt-2 max-h-60 overflow-y-auto rounded-2xl bg-secondary">
          <ul
            role="listbox"
            id={listboxId}
            className="divide-y divide-border/50"
          >
            {filtered.map((item, index) => (
              <li
                role="option"
                aria-selected={activeIndex === index}
                id={optionId(index)}
                key={item.id}
                className={`min-h-12 cursor-pointer px-4 py-3 text-[15px] ${activeIndex === index ? "bg-card" : ""}`}
                onPointerDown={(event) => event.preventDefault()}
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => choose(item)}
              >
                <div className="flex items-center justify-between gap-3">
                  <div className="min-w-0">
                    <p className="wrap-anywhere">{item.name}</p>
                    {item.detail !== undefined && item.detail !== null && (
                      <p className="mt-0.5 text-[12px] text-muted-foreground">
                        {item.detail}
                      </p>
                    )}
                  </div>
                  <span className="shrink-0 text-[13px] text-muted-foreground">
                    {suggestionBadge}
                  </span>
                </div>
              </li>
            ))}
            {createVisible && (
              <li
                role="option"
                aria-selected={activeIndex === filtered.length}
                id={optionId(filtered.length)}
                className={`min-h-12 cursor-pointer px-4 py-3 text-[15px] font-bold text-accent-ink ${activeIndex === filtered.length ? "bg-card" : ""}`}
                onPointerDown={(event) => event.preventDefault()}
                onMouseDown={(event) => event.preventDefault()}
                onClick={commitTypedName}
              >
                ＋ 「{trimmed}」を新しく登録
              </li>
            )}
          </ul>
        </div>
      )}
    </div>
  );
}
