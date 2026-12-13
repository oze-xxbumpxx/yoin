import type { CatalogServiceOptions } from "./shared.ts";

export function catalogChangeNoticesModule(_options: CatalogServiceOptions) {
  async function deleteChangeNoticesForUser(groupId: string, userId: string) {
    throw new Error("deleteChangeNoticesForUser is not implemented");
  }

  async function deleteChangeNoticesForGroup(groupId: string) {
    throw new Error("deleteChangeNoticesForGroup is not implemented");
  }

  return { deleteChangeNoticesForUser, deleteChangeNoticesForGroup };
}
