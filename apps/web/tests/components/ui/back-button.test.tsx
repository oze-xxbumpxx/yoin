// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { BackButton } from "../../../src/components/ui/back-button";

afterEach(cleanup);

describe("BackButton", () => {
  it("uses a 36px raised circle with the back mark", () => {
    render(<BackButton />);
    const button = screen.getByRole("button", { name: "戻る" });
    expect(button.className).toContain("size-9");
    expect(button.className).toContain("rounded-full");
    expect(button.className).toContain("bg-secondary");
    expect(button.textContent).toBe("‹");
  });

  it("can wrap a link without losing the accessible name", () => {
    render(<BackButton asChild label="公演へ戻る"><a href="../">公演へ戻る</a></BackButton>);
    const link = screen.getByRole("link", { name: "公演へ戻る" });
    expect(link.className).toContain("size-9");
    expect(link.getAttribute("href")).toBe("../");
  });
});
