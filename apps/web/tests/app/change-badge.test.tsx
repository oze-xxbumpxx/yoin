// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { ChangeBadge } from "../../src/app/change-badge";

afterEach(() => cleanup());

describe("ChangeBadge", () => {
  it("shows only that a concert changed and renders nothing without changes", () => {
    const view = render(<ChangeBadge changed={["date", "time", "venue"]} />);
    expect(screen.getByText("変更あり")).toBeTruthy();
    expect(screen.queryByText("日付")).toBeNull();
    expect(screen.queryByText("時刻")).toBeNull();
    expect(screen.queryByText("会場")).toBeNull();
    view.rerender(<ChangeBadge changed={null} />);
    expect(screen.queryByText("変更あり")).toBeNull();
    view.rerender(<ChangeBadge changed={[]} />);
    expect(screen.queryByText("変更あり")).toBeNull();
  });
});
