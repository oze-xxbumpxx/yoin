// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { StatusBadge } from "../../../src/components/ui/status-badge";
import type { StatusBadgeTone } from "../../../src/components/ui/status-badge";

afterEach(cleanup);

describe("StatusBadge", () => {
  it.each([
    ["success", "bg-status-success-soft", "text-status-success"],
    ["info", "bg-status-info-soft", "text-status-info"],
    ["neutral", "bg-status-neutral-soft", "text-status-neutral"],
    ["danger", "bg-status-danger-soft", "text-status-danger"],
    ["accent", "bg-status-accent-soft", "text-status-accent"],
  ] as const)("uses the %s MVP1 badge colors", (tone: StatusBadgeTone, background: string, text: string) => {
    render(<StatusBadge tone={tone}>当選</StatusBadge>);
    const badge = screen.getByText("当選");
    expect(badge.className).toContain(background);
    expect(badge.className).toContain(text);
  });

  it("uses the small rounded badge shape", () => {
    render(<StatusBadge tone="success">受取済み</StatusBadge>);
    const badge = screen.getByText("受取済み");
    expect(badge.className).toContain("rounded-full");
    expect(badge.className).toContain("text-[11.5px]");
    expect(badge.className).toContain("font-bold");
  });
});
