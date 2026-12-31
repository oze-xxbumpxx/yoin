import { render } from "@testing-library/react";
import { createMemoryRouter, RouterProvider } from "react-router";
import { AccountProvider } from "../../src/app/account-provider";
import { createRegistrationApi } from "../../src/app/registration";
import type { ConcertDetail, ConcertDraft, ConcertListItem } from "../../src/app/registration";
import { appRoutes } from "../../src/app/routes";
import { createSessionStore } from "../../src/app/session";
import { SessionProvider } from "../../src/app/session-provider";

export const concertAccount = {
  kind: "registered" as const,
  user: { userId: "user", displayName: "User", personalGroupId: "personal", canIssueRecoveryLinks: false },
};

export function renderConcertApp(path: string, overrides: Partial<ReturnType<typeof createRegistrationApi>>) {
  const router = createMemoryRouter(appRoutes, { initialEntries: [path] });
  const store = createSessionStore();
  const api = {
    ...createRegistrationApi(window.location.origin),
    readAccount: async () => concertAccount,
    ticketApplications: async () => [],
    tours: async () => [],
    merchSummary: async () => ({ itemCount: 0, myPurchaseCount: 0 }),
    setlist: async () => ({ version: 0, items: [], updatedBy: null, updatedAt: null }),
    ...overrides,
  };
  render(<AccountProvider store={store} api={api}><SessionProvider store={store}><RouterProvider router={router} /></SessionProvider></AccountProvider>);
  return { router, store };
}

export function concertListItem(overrides: Partial<ConcertListItem> = {}): ConcertListItem {
  return {
    id: "00000000-0000-7000-8000-000000000101",
    title: "Spring Live",
    date: "2027-01-10",
    doorsOpenAt: "17:30",
    startsAt: "18:00",
    officialUrl: "https://example.test/live",
    venue: { id: "venue", name: "Hall", nearestStation: "Shibuya", memo: null },
    artists: [{ id: "artist", name: "First Act", color: "#1565C0", position: 1 }],
    tour: null,
    changed: null,
    ...overrides,
  };
}

export function concertDetail(overrides: Partial<ConcertDetail> = {}): ConcertDetail {
  return {
    ...concertListItem(),
    setlistCount: 0,
    blockers: { ticketApplications: 0, setlistItems: 0, attendances: 0, merchItems: 0, merchLists: 0 },
    changed: null,
    changedAt: null,
    ...overrides,
  };
}

export function concertDraft(overrides: Partial<ConcertDraft> = {}): ConcertDraft {
  return {
    id: "00000000-0000-7000-8000-000000000102",
    createdAt: "2027-01-01T00:00:00+09:00",
    tour: null,
    concerts: [{
      title: "Draft Live",
      date: "2027-01-10",
      doorsOpenAt: null,
      startsAt: null,
      officialUrl: null,
      venue: null,
      artists: [],
    }],
    ...overrides,
  };
}
