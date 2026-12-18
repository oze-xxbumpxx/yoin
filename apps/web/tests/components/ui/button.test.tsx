// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { Button } from "../../../src/components/ui/button";

afterEach(cleanup);

describe("Button", () => {
  it("uses the primary MVP1 shape and colors by default", () => {
    render(<Button>保存</Button>);
    const button = screen.getByRole("button", { name: "保存" });
    expect(button.className).toContain("min-h-11");
    expect(button.className).toContain("rounded-[12px]");
    expect(button.className).toContain("bg-primary");
    expect(button.className).toContain("text-primary-foreground");
    expect(button.className).not.toContain("rounded-full");
  });

  it("uses the raised surface for the secondary button", () => {
    render(<Button variant="secondary">戻る</Button>);
    const button = screen.getByRole("button", { name: "戻る" });
    expect(button.className).toContain("bg-secondary");
    expect(button.className).toContain("text-secondary-foreground");
  });

  it("keeps the danger button text-only", () => {
    render(<Button variant="danger">消す</Button>);
    const button = screen.getByRole("button", { name: "消す" });
    expect(button.className).toContain("bg-transparent");
    expect(button.className).toContain("text-destructive");
    expect(button.className).not.toContain("bg-primary");
    expect(button.className).not.toContain("bg-secondary");
  });

  it("uses a round pill for the small button next to a heading", () => {
    render(<Button size="sm">追加</Button>);
    const button = screen.getByRole("button", { name: "追加" });
    expect(button.className).toContain("min-h-11");
    expect(button.className).toContain("rounded-full");
    expect(button.className).toContain("px-4");
  });

  it("keeps rendering a child link through asChild", () => {
    render(<Button asChild><a href="/next">開く</a></Button>);
    const link = screen.getByRole("link", { name: "開く" });
    expect(link.className).toContain("bg-primary");
    expect(link.getAttribute("href")).toBe("/next");
  });
});
