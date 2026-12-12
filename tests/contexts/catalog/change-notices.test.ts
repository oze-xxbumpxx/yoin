import { describe, expect, it } from "vitest";
import { catalogService } from "../../../src/contexts/catalog/index.ts";
import type { GroupDatabase } from "../../../src/contexts/group/index.ts";

function unusedDb(): GroupDatabase {
  return {
    prepare: () => { throw new Error("placeholders do not read rows"); },
    batch: async () => { throw new Error("placeholders do not write rows"); },
  };
}

describe("catalog change notice deletion placeholders", () => {
  it("exposes the deletion functions and rejects until CC05 implements them", async () => {
    const service = catalogService({ db: unusedDb() });
    await expect(service.deleteChangeNoticesForUser("group", "user")).rejects.toThrow("deleteChangeNoticesForUser is not implemented");
    await expect(service.deleteChangeNoticesForGroup("group")).rejects.toThrow("deleteChangeNoticesForGroup is not implemented");
  });
});
