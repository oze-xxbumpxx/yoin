import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

function read(path: string) {
  return readFileSync(path, "utf8");
}

function indexOfOrThrow(source: string, needle: string) {
  const index = source.indexOf(needle);
  if (index < 0) throw new Error(`missing ${needle}`);
  return index;
}

describe("mutations check version and replay before later validation", () => {
  it("rejects a stale ticket patch before validating dates", () => {
    const source = read("src/contexts/ticket/ticket-applications.ts");
    const update = source.slice(indexOfOrThrow(source, "async function updateApplication"));
    expect(indexOfOrThrow(update, 'throw new GroupError("stale_version")'))
      .toBeLessThan(indexOfOrThrow(update, "throwTicketDateErrors"));
  });

  it("replays an identical ticket create before validating dates", () => {
    const source = read("src/contexts/ticket/ticket-applications.ts");
    const create = source.slice(indexOfOrThrow(source, "async function createApplication"));
    expect(indexOfOrThrow(create, "status: 200"))
      .toBeLessThan(indexOfOrThrow(create, "throwTicketDateErrors"));
  });

  it("rejects a stale distribution save before validating items", () => {
    const source = read("src/contexts/ticket/ticket-applications.ts");
    const distribution = source.slice(indexOfOrThrow(source, "function distributionInput"));
    expect(indexOfOrThrow(distribution, 'throw new GroupError("stale_version")'))
      .toBeLessThan(indexOfOrThrow(distribution, 'invalid("items"'));
  });

  it("keeps the concurrent concert time test and the confirm unlock test", () => {
    expect(read("tests/contexts/catalog/concert-write.test.ts"))
      .toContain('it("rechecks time order inside the write batch when partial time updates overlap"');
    expect(read("apps/web/tests/app/concert-draft.test.tsx"))
      .toContain('it("unlocks the rows when a retried confirmation is rejected as invalid input"');
    expect(read("apps/web/src/app/concert-draft.tsx")).toContain("setConfirmUncertain(false)");
    expect(read("tests/contexts/ticket/ticket-applications.test.ts"))
      .toContain('it("returns stale_version before validating dates in a patch from an old version"');
    expect(read("tests/contexts/ticket/ticket-applications.test.ts"))
      .toContain('it("replays an identical create without revalidating dates after time or the concert date changes"');
  });

  it("stores only changed attendance draft fields and keeps untouched saved values", () => {
    const source = read("apps/web/src/app/attendance-record.tsx");
    expect(source).toContain("seat: seat === savedSeat ? null : seat");
    expect(source).toContain("comment: comment === savedComment ? null : comment");
    expect(read("apps/web/tests/app/attendance-record.test.tsx"))
      .toContain('it("keeps newly saved values in fields the draft did not change"');
  });
});
