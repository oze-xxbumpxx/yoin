// @vitest-environment jsdom
import { cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { InitialAvatar } from "../../../src/components/ui/initial-avatar";

afterEach(cleanup);

describe("InitialAvatar", () => {
  it("shows the first character in a 32px circle with the member color", () => {
    const { container } = render(<InitialAvatar name="しろ" color="#C2185B" />);
    const avatar = container.querySelector('[data-slot="initial-avatar"]');
    expect(avatar?.textContent).toBe("し");
    expect(avatar?.className).toContain("size-8");
    expect(avatar?.className).toContain("rounded-full");
    expect((avatar as HTMLElement).style.getPropertyValue("--avatar-color")).toBe("#C2185B");
    expect(avatar?.getAttribute("aria-hidden")).toBe("true");
  });

  it("reads the first Unicode code point instead of splitting a surrogate pair", () => {
    const { container } = render(<InitialAvatar name="𠮷田" color="#1565C0" />);
    expect(container.querySelector('[data-slot="initial-avatar"]')?.textContent).toBe("𠮷");
  });
});
