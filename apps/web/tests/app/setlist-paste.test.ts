import { describe, expect, it } from "vitest";
import { parseSetlistPaste } from "../../src/app/setlist-paste";

describe("parseSetlistPaste", () => {
  it.each([
    ["1. 夜を越えて", { title: "夜を越えて", note: null }],
    ["01．夜を越えて", { title: "夜を越えて", note: null }],
    ["1) 夜を越えて", { title: "夜を越えて", note: null }],
    ["１．夜を越えて", { title: "夜を越えて", note: null }],
    ["１．ＡＢＣの歌", { title: "ＡＢＣの歌", note: null }],
    ["M1 夜を越えて", { title: "夜を越えて", note: null }],
    ["M-1 夜を越えて", { title: "夜を越えて", note: null }],
    ["M01.夜を越えて", { title: "夜を越えて", note: null }],
    ["EN1 いつもの歌", { title: "いつもの歌", note: "アンコール" }],
    ["EN. いつもの歌", { title: "いつもの歌", note: "アンコール" }],
    ["Encore 1 いつもの歌", { title: "いつもの歌", note: "アンコール" }],
    ["アンコール いつもの歌", { title: "いつもの歌", note: "アンコール" }],
    ["-- MC --", { title: "MC", note: null }],
    ["MC", { title: "MC", note: null }],
  ])("分けた行 %s を表どおりの曲目にする", (line, expected) => {
    expect(parseSetlistPaste(line)).toEqual({ items: [expected], truncatedCount: 0 });
  });

  it("空の行と番号だけの行を捨てる", () => {
    const text = "\n  \n3.\n01．\nM1\nEN1\nアンコール\n";

    expect(parseSetlistPaste(text)).toEqual({ items: [], truncatedCount: 0 });
  });

  it("20行のまとめを順番どおりに分け、アンコールにメモを付ける", () => {
    const lines = [
      ...Array.from({ length: 18 }, (_, index) => `${index + 1}. 曲${index + 1}`),
      "MC",
      "EN1 最後の歌",
    ];

    const result = parseSetlistPaste(lines.join("\n"));

    expect(result.truncatedCount).toBe(0);
    expect(result.items).toHaveLength(20);
    expect(result.items.slice(0, 18).map((item) => item.title)).toEqual(
      Array.from({ length: 18 }, (_, index) => `曲${index + 1}`),
    );
    expect(result.items[18]).toEqual({ title: "MC", note: null });
    expect(result.items[19]).toEqual({ title: "最後の歌", note: "アンコール" });
  });

  it("先頭100曲だけを返し、切り捨てた数を返す", () => {
    const text = Array.from({ length: 105 }, (_, index) => `${index + 1}. 曲${index + 1}`).join("\n");

    const result = parseSetlistPaste(text);

    expect(result.items).toHaveLength(100);
    expect(result.items[0]?.title).toBe("曲1");
    expect(result.items[99]?.title).toBe("曲100");
    expect(result.truncatedCount).toBe(5);
  });

  it("同じ文を2回分けても同じ結果になる", () => {
    const text = "１．ＡＢＣの歌\n\n-- MC --\nEncore 1 いつもの歌\n";

    const first = parseSetlistPaste(text);
    const second = parseSetlistPaste(text);

    expect(first).toEqual(second);
    expect(first).not.toBe(second);
    expect(first.items).not.toBe(second.items);
  });

  it("曲名の前後の空白だけを除き、曲名の全角英数は半角に直さない", () => {
    expect(parseSetlistPaste("  １．  ＡＢＣ 123の歌  ")).toEqual({
      items: [{ title: "ＡＢＣ 123の歌", note: null }],
      truncatedCount: 0,
    });
  });
});
