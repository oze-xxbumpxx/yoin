// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { useRef, useState } from "react";
import { afterEach, describe, expect, it } from "vitest";
import { useModalDialog } from "../../src/app/use-modal-dialog";

afterEach(cleanup);

function DialogHarness({ open }: { open: boolean }) {
  const stayButtonRef = useRef<HTMLButtonElement | null>(null);
  const dialogRef = useModalDialog(open, stayButtonRef);
  return (
    <dialog ref={dialogRef} aria-label="確かめ">
      <button ref={stayButtonRef} type="button">やめる</button>
    </dialog>
  );
}

function Page({ keepTrigger }: { keepTrigger: boolean }) {
  const [open, setOpen] = useState(false);
  const [showTrigger, setShowTrigger] = useState(true);
  return (
    <>
      {showTrigger && (
        <button type="button" onClick={() => setOpen(true)}>開く</button>
      )}
      <button
        type="button"
        onClick={() => {
          if (!keepTrigger) setShowTrigger(false);
          setOpen(false);
        }}
      >
        閉じる
      </button>
      <DialogHarness open={open} />
    </>
  );
}

describe("useModalDialog", () => {
  it("閉じると、開く前に焦点があった要素へ戻す", () => {
    render(<Page keepTrigger />);
    const opener = screen.getByRole("button", { name: "開く" });
    opener.focus();
    fireEvent.click(opener);

    expect(document.activeElement).toBe(screen.getByRole("button", { name: "やめる" }));

    fireEvent.click(screen.getByRole("button", { name: "閉じる" }));
    expect(document.activeElement).toBe(opener);
  });

  it("開く前の要素がDOMから外れていても、閉じるときに失敗しない", () => {
    render(<Page keepTrigger={false} />);
    const opener = screen.getByRole("button", { name: "開く" });
    opener.focus();
    fireEvent.click(opener);

    expect(() => {
      fireEvent.click(screen.getByRole("button", { name: "閉じる" }));
    }).not.toThrow();
    expect(screen.queryByRole("button", { name: "開く" })).toBeNull();
    expect(document.activeElement).not.toBe(opener);
  });
});
