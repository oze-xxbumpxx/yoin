// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { WaveformLogo } from "../../../src/components/ui/waveform-logo";

afterEach(cleanup);

describe("WaveformLogo", () => {
  it("shows five waveform bars and the yoin wordmark", () => {
    const { container } = render(<WaveformLogo />);
    const logo = screen.getByText("yoin").parentElement;
    expect(logo?.className).toContain("font-latin");
    expect(logo?.className).toContain("font-extrabold");
    const svg = container.querySelector("svg");
    expect(svg?.getAttribute("stroke")).toBe("var(--accent)");
    expect(svg?.querySelectorAll("path")).toHaveLength(5);
  });
});
