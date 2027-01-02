import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

function read(path: string) {
  return readFileSync(path, "utf8");
}

function sliceBetween(source: string, start: string, end: string) {
  const from = source.indexOf(start);
  const to = source.indexOf(end, from + start.length);
  if (from < 0 || to < 0) throw new Error(`missing section ${start}`);
  return source.slice(from, to);
}

describe("tests fail when the claimed behavior breaks", () => {
  it("requires disband checks to look up future attendance by id and wait for the empty list", () => {
    const source = read("tests/e2e/first-slice/erasure-effects.spec.ts");
    const disband = sliceBetween(source, 'test("G-06:', 'test("G-05:');
    expect(disband).toContain("scenario.ownerFutureAttendanceId");
    expect(disband).toContain("scenario.memberFutureAttendanceId");
    expect(disband).toMatch(/attendance_attendances WHERE id = \$\{sqlText\(scenario\.ownerFutureAttendanceId\)\}/);
    expect(disband).toMatch(/attendance_attendances WHERE id = \$\{sqlText\(scenario\.memberFutureAttendanceId\)\}/);
    expect(disband).toContain("expectAbsentAfterLoaded");
    expect(disband).toContain("これからの参戦は、まだありません。");
    expect(disband).toContain("futureConcertTitle");
  });

  it("requires CX-02 to check song order and the memo on the third song", () => {
    const source = read("tests/e2e/first-slice/two-user.spec.ts");
    const cx02 = sliceBetween(source, 'test("CX-02:', 'test("MVP1-01:');
    expect(cx02).toContain('getByRole("region", { name: "曲目" }).getByRole("listitem")');
    expect(cx02).toContain("/E2E開幕の曲/u");
    expect(cx02).toContain("/E2E中盤の曲/u");
    expect(cx02).toContain("/E2E最後の曲.*アンコール/u");
    expect(cx02).toContain('getByLabel("3曲目のメモ")).toHaveValue("アンコール")');
  });

  it("requires home tests to check the designed order and the upcoming empty state", () => {
    const source = read("apps/web/tests/ticket-home.test.tsx");
    const order = sliceBetween(
      source,
      'it("orders the notification row, attendance prompt, guide banner, and shelf as designed"',
      'it("shows the upcoming empty state when only past concerts exist"',
    );
    expect(order).toContain("[nextConcertRegion, actionRegion]");
    expect(order).toContain("[guide, shelf]");
    expect(order).toContain("before.compareDocumentPosition(after)");
    const empty = sliceBetween(
      source,
      'it("shows the upcoming empty state when only past concerts exist"',
      'it("hides the attendance prompt when the latest past concert is attended or either reading fails"',
    );
    expect(empty).toContain('expect(await screen.findByText("これからの公演は、まだありません")).toBeTruthy();');
  });

  it("requires the confirm step to show expired after the payment deadline", () => {
    const source = read("apps/web/tests/ticket-home.test.tsx");
    const confirm = sliceBetween(
      source,
      'it("shows the expired state when the review renders after the payment deadline passes"',
      'it("warns before leaving a dirty application form"',
    );
    expect(confirm).toContain('getByRole("region", { name: "確認" })');
    expect(confirm).toContain('toBe("状態期限切れ")');
  });

  it("requires GX-05 to wait for the switch list before asserting the disbanded group is gone", () => {
    const source = read("tests/e2e/first-slice/group-management.spec.ts");
    const gx05 = sliceBetween(source, 'test("GX-05:', 'test("GX-06:');
    expect(gx05).toContain("expectAbsentAfterLoaded");
    expect(gx05).toContain('getByRole("button", { name: "グループを作る" })');
  });
});
