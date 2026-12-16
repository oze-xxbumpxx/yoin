import { describe, expect, it } from "vitest";
import { safeLoginReturnPath } from "../../src/app/return-path";

const origin = "https://app.example";

describe("safeLoginReturnPath", () => {
  it.each([
    "/join",
    "/join?token=sample",
    "/join?token=sample#invite",
    "/groups/shared",
    "/groups/shared/",
    "/groups/shared?view=next#upcoming",
    "/groups/shared/members",
    "/groups/shared/members/",
    "/groups/shared/members?tab=invites#list",
    "/groups/shared/account",
    "/groups/shared/account/",
    "/groups/shared/first-run",
    "/groups/shared/first-run/",
    "/groups/shared/first-run?step=1#done",
    "/groups/shared/concerts/concert/edit",
    "/groups/shared/concerts/concert/edit/",
    "/groups/shared/concerts/concert/edit?from=detail#form",
    "/groups/shared/concerts/concert/setlist",
    "/groups/shared/concerts/concert/setlist/",
    "/groups/shared/concerts/concert/setlist?from=detail#songs",
    "/groups/shared/ticket-applications/application",
    "/groups/shared/ticket-applications/application?from=notification#reminder",
    "/groups/shared/ticket-applications/new",
  ])("ログイン後に戻してよい %s は、問い合わせと断片も残す", (path) => {
    expect(safeLoginReturnPath(path, origin)).toBe(path);
  });

  it.each([
    null,
    "",
    "/",
    "/login",
    "/setup",
    "/recover/token",
    "/join/",
    "/join/extra",
    "/groups",
    "/groups/",
    "/groups/shared/Members",
    "/groups/shared/Account",
    "/groups/shared/First-run",
    "/groups/shared/members/extra",
    "/groups/shared/account/extra",
    "/groups/shared/first-run/extra",
    "/groups/shared/held-reminders",
    "/groups/shared/concerts",
    "/groups/shared/concerts/concert",
    "/groups/shared/concerts/concert/Edit",
    "/groups/shared/concerts/concert/edit/extra",
    "/groups/shared/concerts/concert/setlist/extra",
    "/groups/shared/push",
    "/groups/shared/concert-drafts/new",
    "/groups/shared/concert-drafts/draft",
    "/groups/shared/ticket-applications",
    "/groups/shared/ticket-applications/application/edit",
    "/groups/shared/settings",
    "https://app.example/groups/shared",
    "https://external.example/groups/shared/members",
    "//external.example/groups/shared",
    "/\\external.example/groups/shared",
    "/%2Fgroups/shared",
    "/groups/../shared/members",
    "/groups/shared/members/../account",
    "/groups/shared/./account",
    "/groups/%2e%2e/shared/account",
    "/groups/shared/ticket-applications/%2e%2e",
    "/groups/shared/account%2fextra",
    "/login?returnTo=/groups/shared/members",
  ])("ログイン後には戻さない %s", (path) => {
    expect(safeLoginReturnPath(path, origin)).toBeNull();
  });
});
