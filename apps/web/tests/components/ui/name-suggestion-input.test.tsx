// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  NameSuggestionInput,
  normalizePickedName,
} from "../../../src/components/ui/name-suggestion-input";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

function Harness({
  suggestions = [
    { id: "hall-1", name: "Existing Hall" },
    { id: "hall-2", name: "Second Hall" },
  ],
  initialValue = "",
  showCreate = false,
  onSelect = vi.fn(),
  onCommitText = vi.fn(),
}: {
  suggestions?: { id: string; name: string }[];
  initialValue?: string;
  showCreate?: boolean;
  onSelect?: (item: { id: string; name: string }) => void;
  onCommitText?: (name: string) => void;
}) {
  const [value, setValue] = useState(initialValue);
  return (
    <NameSuggestionInput
      id="test-name"
      label="名前"
      inputClassName="input"
      value={value}
      suggestions={suggestions}
      showCreate={showCreate}
      onValueChange={setValue}
      onSelect={onSelect}
      onCommitText={onCommitText}
      commitOnBlur
      commitOnEnter
    />
  );
}

describe("NameSuggestionInput", () => {
  it("normalizes width, case, and spaces for exact-name comparison", () => {
    expect(normalizePickedName("Ｅｘｉｓｔｉｎｇ　Ｈａｌｌ")).toBe(
      "existinghall",
    );
    expect(normalizePickedName(" existing  hall ")).toBe("existinghall");
  });

  it("opens an in-flow listbox on focus and filters candidates locally", () => {
    render(<Harness />);
    const input = screen.getByRole("combobox", { name: "名前" });
    expect(input.getAttribute("aria-expanded")).toBe("false");

    fireEvent.focus(input);
    expect(input.getAttribute("aria-expanded")).toBe("true");
    expect(screen.getByRole("listbox")).toBeTruthy();
    expect(screen.getAllByRole("option")).toHaveLength(2);
    const list = screen.getByRole("listbox").parentElement;
    expect(list?.className).toContain("max-h-60");
    expect(list?.className).toContain("overflow-y-auto");
    expect(list?.className).not.toContain("absolute");

    fireEvent.change(input, { target: { value: "ＥＸＩ" } });
    expect(screen.getAllByRole("option")).toHaveLength(1);
    expect(screen.getByRole("option", { name: /Existing Hall/u })).toBeTruthy();
  });

  it("shows all registered candidates when a filled field is pressed", () => {
    render(<Harness initialValue="Exi" />);
    const input = screen.getByRole("combobox", { name: "名前" });

    fireEvent.focus(input);
    fireEvent.click(input);
    expect(screen.getAllByRole("option")).toHaveLength(2);

    fireEvent.change(input, { target: { value: "Sec" } });
    expect(screen.getAllByRole("option")).toHaveLength(1);
    expect(screen.getByRole("option", { name: /Second Hall/u })).toBeTruthy();
    fireEvent.click(input);
    expect(screen.getAllByRole("option")).toHaveLength(1);
  });

  it("scrolls the active candidate into view", () => {
    render(<Harness />);
    const input = screen.getByRole("combobox", { name: "名前" });
    fireEvent.focus(input);
    const scrollIntoView = vi.fn<HTMLElement["scrollIntoView"]>();
    for (const option of screen.getAllByRole("option")) {
      option.scrollIntoView = scrollIntoView;
    }

    fireEvent.keyDown(input, { key: "ArrowDown" });
    expect(scrollIntoView).toHaveBeenCalledExactlyOnceWith({ block: "nearest" });
  });

  it("chooses the active candidate with the keyboard", () => {
    const onSelect = vi.fn();
    const onCommitText = vi.fn();
    render(<Harness onSelect={onSelect} onCommitText={onCommitText} />);
    const input = screen.getByRole("combobox", { name: "名前" });
    fireEvent.focus(input);
    fireEvent.keyDown(input, { key: "ArrowDown" });
    fireEvent.keyDown(input, { key: "Enter" });
    expect(onSelect).toHaveBeenCalledExactlyOnceWith({
      id: "hall-1",
      name: "Existing Hall",
    });
    expect(onCommitText).not.toHaveBeenCalled();
  });

  it("keeps mouse selection from also committing the typed text on blur", () => {
    const onSelect = vi.fn();
    const onCommitText = vi.fn();
    render(<Harness onSelect={onSelect} onCommitText={onCommitText} />);
    const input = screen.getByRole("combobox", { name: "名前" });
    fireEvent.focus(input);
    fireEvent.change(input, { target: { value: "Exi" } });
    const option = screen.getByRole("option", { name: /Existing Hall/u });
    expect(fireEvent.pointerDown(option)).toBe(false);
    fireEvent.click(option);
    expect(onSelect).toHaveBeenCalledExactlyOnceWith({
      id: "hall-1",
      name: "Existing Hall",
    });
    expect(onCommitText).not.toHaveBeenCalled();
  });

  it("commits one typed name on blur", () => {
    const onCommitText = vi.fn();
    render(<Harness onCommitText={onCommitText} />);
    const input = screen.getByRole("combobox", { name: "名前" });
    fireEvent.change(input, { target: { value: "Typed Name" } });
    fireEvent.blur(input);
    expect(onCommitText).toHaveBeenCalledExactlyOnceWith("Typed Name");
  });

  it("keeps the list in place until a mouse click that moves focus finishes", async () => {
    const onCommitText = vi.fn();
    render(<Harness onCommitText={onCommitText} />);
    const input = screen.getByRole("combobox", { name: "名前" });
    fireEvent.focus(input);
    fireEvent.change(input, { target: { value: "Exi" } });
    fireEvent.pointerDown(document.body);
    fireEvent.blur(input);

    expect(onCommitText).not.toHaveBeenCalled();
    expect(screen.getByRole("listbox")).toBeTruthy();

    fireEvent.pointerUp(document.body);
    expect(onCommitText).not.toHaveBeenCalled();
    expect(screen.getByRole("listbox")).toBeTruthy();
    fireEvent.click(document.body);
    await waitFor(() =>
      expect(onCommitText).toHaveBeenCalledExactlyOnceWith("Exi"),
    );
    expect(screen.queryByRole("listbox")).toBeNull();
  });

  it("keeps the list in place when touch sends blur after pointerup", async () => {
    const onCommitText = vi.fn();
    render(<Harness onCommitText={onCommitText} />);
    const input = screen.getByRole("combobox", { name: "名前" });
    fireEvent.focus(input);
    fireEvent.change(input, { target: { value: "Exi" } });
    fireEvent.pointerDown(document.body);
    fireEvent.pointerUp(document.body);
    fireEvent.blur(input);

    expect(onCommitText).not.toHaveBeenCalled();
    expect(screen.getByRole("listbox")).toBeTruthy();

    fireEvent.click(document.body);
    await waitFor(() =>
      expect(onCommitText).toHaveBeenCalledExactlyOnceWith("Exi"),
    );
    expect(screen.queryByRole("listbox")).toBeNull();
  });

  it("does not commit an empty field on blur", () => {
    const onCommitText = vi.fn();
    render(<Harness onCommitText={onCommitText} />);
    const input = screen.getByRole("combobox", { name: "名前" });
    fireEvent.focus(input);
    fireEvent.blur(input);
    expect(onCommitText).not.toHaveBeenCalled();
  });

  it("does not commit while Japanese IME composition is being confirmed", () => {
    const onCommitText = vi.fn();
    render(<Harness onCommitText={onCommitText} />);
    const input = screen.getByRole("combobox", { name: "名前" });
    fireEvent.change(input, { target: { value: "あーティスト" } });
    fireEvent.compositionStart(input);
    fireEvent.keyDown(input, { key: "Enter" });
    expect(onCommitText).not.toHaveBeenCalled();
    fireEvent.compositionEnd(input);
    fireEvent.keyDown(input, { key: "Enter", keyCode: 229 });
    expect(onCommitText).not.toHaveBeenCalled();
    fireEvent.keyDown(input, { key: "Enter" });
    expect(onCommitText).toHaveBeenCalledExactlyOnceWith("あーティスト");
  });

  it("offers the typed name as a new registration", () => {
    const onCommitText = vi.fn();
    render(<Harness showCreate onCommitText={onCommitText} />);
    const input = screen.getByRole("combobox", { name: "名前" });
    fireEvent.focus(input);
    fireEvent.change(input, { target: { value: "New Name" } });
    fireEvent.click(
      screen.getByRole("option", { name: "＋ 「New Name」を新しく登録" }),
    );
    expect(onCommitText).toHaveBeenCalledExactlyOnceWith("New Name");
  });
});
