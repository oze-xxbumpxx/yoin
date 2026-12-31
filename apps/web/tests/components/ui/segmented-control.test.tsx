// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { SegmentedControl } from "../../../src/components/ui/segmented-control";

afterEach(cleanup);

const options = [
  { value: "upcoming", label: "これから" },
  { value: "past", label: "過去" },
] as const;

describe("SegmentedControl", () => {
  it("shows two radio options and marks the selected one", () => {
    render(<SegmentedControl label="公演の期間" options={options} value="upcoming" onValueChange={() => undefined} />);
    const group = screen.getByRole("radiogroup", { name: "公演の期間" });
    expect(group.className).toContain("grid-cols-2");
    expect(group.className).toContain("bg-card");
    expect(group.className).toContain("shadow-[inset_0_0_0_1px_var(--line)]");
    const upcoming = screen.getByRole("radio", { name: "これから" });
    const past = screen.getByRole("radio", { name: "過去" });
    expect(upcoming.getAttribute("aria-checked")).toBe("true");
    expect(past.getAttribute("aria-checked")).toBe("false");
    expect(upcoming.className).toContain("bg-border");
    expect(upcoming.className).toContain("shadow-[inset_0_0_0_1px_var(--field-line)]");
    expect(past.className).not.toContain("shadow-[inset_0_0_0_1px_var(--field-line)]");
    expect(upcoming.tabIndex).toBe(0);
    expect(past.tabIndex).toBe(-1);
  });

  it("chooses the other option by click and arrow keys", () => {
    const onValueChange = vi.fn();
    render(<SegmentedControl label="公演の期間" options={options} value="upcoming" onValueChange={onValueChange} />);
    fireEvent.click(screen.getByRole("radio", { name: "過去" }));
    expect(onValueChange).toHaveBeenLastCalledWith("past");
    fireEvent.keyDown(screen.getByRole("radio", { name: "これから" }), { key: "ArrowRight" });
    expect(onValueChange).toHaveBeenLastCalledWith("past");
    fireEvent.keyDown(screen.getByRole("radio", { name: "これから" }), { key: "ArrowLeft" });
    expect(onValueChange).toHaveBeenLastCalledWith("upcoming");
  });
});
