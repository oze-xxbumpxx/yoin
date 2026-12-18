// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { Button } from "../../../src/components/ui/button";
import { EmptyState } from "../../../src/components/ui/empty-state";

afterEach(cleanup);

describe("EmptyState", () => {
  it("places the icon, title and description in a dotted frame", () => {
    render(<EmptyState icon={<span data-testid="icon">券</span>} title="これからの公演はありません" description="公演を登録すると、ここに次の予定が表示されます。" />);
    const title = screen.getByRole("heading", { name: "これからの公演はありません" });
    const frame = title.parentElement;
    expect(frame?.className).toContain("border-dashed");
    expect(frame?.className).toContain("rounded-2xl");
    expect(screen.getByTestId("icon")).toBeTruthy();
    expect(screen.getByText("公演を登録すると、ここに次の予定が表示されます。")).toBeTruthy();
  });

  it("places one primary action below the dotted frame", () => {
    const { container } = render(<EmptyState icon={<span>券</span>} title="空です" description="説明" action={<Button>公演を追加する</Button>} />);
    const action = screen.getByRole("button", { name: "公演を追加する" });
    const frame = screen.getByRole("heading", { name: "空です" }).parentElement;
    expect(frame?.contains(action)).toBe(false);
    expect(container.querySelector('[data-slot="empty-state"]')?.contains(action)).toBe(true);
    expect(action.className).toContain("bg-primary");
  });
});
