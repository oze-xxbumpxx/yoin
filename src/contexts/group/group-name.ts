import { GroupError } from "./group-access.ts";

/** グループ名は前後の空白を除き、コードポイントで1〜50字にする。 */
export function normalizedGroupName(value: unknown, path = "name"): string {
  if (typeof value !== "string") {
    throw new GroupError("invalid_input", { errors: [{ path, code: "invalid_type" }] });
  }
  const name = value.trim();
  const length = [...name].length;
  if (length < 1) throw new GroupError("invalid_input", { errors: [{ path, code: "too_small" }] });
  if (length > 50) throw new GroupError("invalid_input", { errors: [{ path, code: "too_big" }] });
  return name;
}
