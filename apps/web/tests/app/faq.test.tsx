// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router";
import { afterEach, describe, expect, it } from "vitest";
import { Faq } from "../../src/app/faq";

function renderFaq() {
  return render(
    <MemoryRouter initialEntries={["/groups/band/faq"]}>
      <Routes>
        <Route path="/groups/:groupId/faq" element={<Faq />} />
      </Routes>
    </MemoryRouter>,
  );
}

afterEach(cleanup);

describe("S-28 faq screen", () => {
  it("shows the approved introduction, three quick reference cards, four sections, and twenty-one closed questions", () => {
    const { container } = renderFaq();

    expect(screen.getByRole("heading", { name: "よくある質問", level: 1 })).toBeTruthy();
    expect(screen.getByText("どの操作も元には戻せません。実行する前の画面で、消えるものと残るものを件数つきで確かめられます。")).toBeTruthy();
    for (const operation of ["グループを抜ける・外す", "グループを解散する", "退会する"]) {
      expect(screen.getByRole("heading", { name: operation, level: 2 })).toBeTruthy();
    }
    expect(screen.getByText("本人（外すのはオーナー）")).toBeTruthy();
    expect(screen.getByText("行った公演の記録、グループの公演やグッズ")).toBeTruthy();
    expect(screen.getByText("自分のチケット申込すべて、これからの参戦")).toBeTruthy();
    expect(screen.getByText("「行った公演の記録」は、公演日が操作の日（日本時間）か、それより前の公演に「行った」などの参戦を付けたものです。")).toBeTruthy();
    for (const title of ["抜ける・外す", "解散", "退会", "データの削除"]) {
      expect(screen.getByRole("heading", { name: title, level: 2 })).toBeTruthy();
    }
    const items = Array.from(container.querySelectorAll("details"));
    expect(items).toHaveLength(21);
    expect(items.every((item) => !item.open)).toBe(true);

    const navigation = screen.getByRole("navigation", { name: "グループのナビゲーション" });
    expect(within(navigation).getByRole("link", { name: /自分/u }).getAttribute("aria-current")).toBe("page");
  });

  it("uses the aligned wording in the revised answers", () => {
    renderFaq();

    for (const question of ["抜けた（外された）あと、何が見られますか。", "グッズはどうなりますか。", "もう一度入れますか。", "何が消えますか。"]) {
      fireEvent.click(screen.getByText(question));
    }

    expect(screen.getByText(/公演名、日付、会場、アーティスト、セトリ、座席、ひとことを/u)).toBeTruthy();
    expect(screen.getByText(/その人が頼んだグッズと書きかけの下書きは消えます。/u)).toBeTruthy();
    expect(screen.getByText(/そのときは、少し時間をおいてもう一度お試しください。/u)).toBeTruthy();
    expect(screen.getByText(/申し込んだチケット、頼んだグッズ、下書き、通知先、自分用グループが消えます。/u)).toBeTruthy();
  });

  it("opens more than one answer at the same time and keeps the approved line break", () => {
    const { container } = renderFaq();

    const first = screen.getByText("グループを抜けるには、どうしますか。").closest("details");
    const second = screen.getByText("メンバーを外すには、どうしますか。").closest("details");
    if (first === null || second === null) throw new Error("faq details are missing");
    fireEvent.click(screen.getByText("グループを抜けるには、どうしますか。"));
    fireEvent.click(screen.getByText("メンバーを外すには、どうしますか。"));

    expect(first.open).toBe(true);
    expect(second.open).toBe(true);
    expect(screen.getByText("ホームの上にある「メンバー」の丸い印から「メンバーと招待」を開き、「グループの設定」の「グループを抜ける」を押します。")).toBeTruthy();

    const reentry = screen.getByText("もう一度入れますか。").closest("details");
    if (reentry === null) throw new Error("reentry detail is missing");
    fireEvent.click(screen.getByText("もう一度入れますか。"));
    expect(reentry.open).toBe(true);
    expect(reentry.querySelectorAll("p")).toHaveLength(2);
    expect(container.textContent).toContain("入り直しても、消えたデータは戻りません。");
  });
});
