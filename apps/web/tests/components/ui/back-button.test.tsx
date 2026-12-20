// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { BackButton } from "../../../src/components/ui/back-button";

afterEach(cleanup);

describe("BackButton", () => {
  it("uses a 36px raised circle with the back mark", () => {
    render(<BackButton />);
    const button = screen.getByRole("button", { name: "戻る" });
    expect(button.className).toContain("rounded-full");
    expect(button.className).toContain("bg-secondary");
    expect(button.textContent).toBe("‹");
  });

  it("keeps the visible circle 36px inside a 44px hit area", () => {
    render(<BackButton />);
    const button = screen.getByRole("button", { name: "戻る" });
    expect(button.className).toContain("size-11");
    expect(button.className).toContain("p-1");
    expect(button.className).toContain("bg-clip-content");
    expect(button.className).toContain("-m-1");
    expect(button.className).not.toContain("size-9");
  });

  it("can wrap a link without losing the accessible name or the hit area", () => {
    render(<BackButton asChild label="公演へ戻る"><a href="../">公演へ戻る</a></BackButton>);
    const link = screen.getByRole("link", { name: "公演へ戻る" });
    expect(link.className).toContain("size-11");
    expect(link.className).toContain("p-1");
    expect(link.className).toContain("bg-clip-content");
    expect(link.getAttribute("href")).toBe("../");
  });
});
