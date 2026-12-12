// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { ChangeBadge } from "../../src/app/change-badge";

afterEach(() => cleanup());

describe("ChangeBadge", () => {
  it("turns changed fields into Japanese badges and renders nothing without changes", () => {
    const view = render(<ChangeBadge changed={["date", "time", "venue"]} />);
    expect(screen.getByText("日付")).toBeTruthy();
    expect(screen.getByText("時刻")).toBeTruthy();
    expect(screen.getByText("会場")).toBeTruthy();
    view.rerender(<ChangeBadge changed={null} />);
    expect(screen.queryByText("日付")).toBeNull();
    view.rerender(<ChangeBadge changed={[]} />);
    expect(screen.queryByText("日付")).toBeNull();
  });
});
