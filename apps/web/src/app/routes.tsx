import { useEffect, useRef, useState } from "react";
import { Link, Navigate, Outlet, useLocation, useParams, useRoutes, useSearchParams } from "react-router";
import type { RouteObject } from "react-router";
import { Button } from "../components/ui/button";
import { ConcertArtEntryHeader } from "../components/ui/concert-art";
import { RegistrationScreen } from "./registration-screen";
import { useAccount } from "./account-provider";
import { ArtistSummary } from "./artist-summary";
import { AttendanceList } from "./attendance-list";
import { AttendanceRecordScreen } from "./attendance-record";
import { FirstRun, Join } from "./join";
import { AccountSettings, Login } from "./login";
import { ConcertDetail } from "./concert-detail";
import { ConcertDraftScreen } from "./concert-draft";
import { ConcertEdit } from "./concert-edit";
import { ConcertList } from "./concert-list";
import { GroupHome } from "./home";
import { PushDevices } from "./push";
import { NewTicketApplicationScreen, TicketApplicationScreen } from "./ticket";
import { MembersAndInvites } from "./members-and-invites";
import { MerchDraftRoute } from "./merch-draft";
import { MerchBuyListScreen } from "./merch-buy-list";
import { MerchList } from "./merch-list";
import { MerchRequestedListRoute } from "./merch-requested-list";
import { HeldReminders } from "./held-reminders";
import { readLastGroup, writeLastGroup } from "./group-storage";
import { myGroupNavigationState } from "./my-navigation";
import { Recovery } from "./recovery";
import { safeLoginReturnPath } from "./return-path";
import { useSession } from "./session-provider";
import { SetlistScreen } from "./setlist";
import { Setup } from "./setup";

function AppLayout() {
  const { pathname, search } = useLocation();
  const account = useAccount();
  const remoteSignOut = account?.remoteSignOut;
  const main = useRef<HTMLElement>(null);
  const focusTarget = search;
  useEffect(() => {
    main.current?.querySelector("h1")?.focus();
  }, [pathname, focusTarget, remoteSignOut]);
  return (
    <div className="group/layout mx-auto flex min-h-dvh w-full max-w-lg flex-col px-4 pt-[max(2rem,env(safe-area-inset-top))] pb-[max(2rem,env(safe-area-inset-bottom))] has-[[data-registration-screen]]:pt-[max(3.5rem,calc(env(safe-area-inset-top)+0.5rem))]">
      <header className="group-has-[[data-group-shell]]/layout:hidden group-has-[[data-entry-header]]/layout:hidden">
        <Link to="/" className="inline-flex min-h-11 items-center gap-2 rounded-lg font-latin text-2xl font-bold focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-ring">
          <img src="/icons/icon-192.png" alt="" width={40} height={40} className="rounded-lg" />
          yoin
        </Link>
      </header>
      <main ref={main} className="my-auto py-12 has-[[data-registration-screen]]:my-0 has-[[data-registration-screen]]:py-8 has-[[data-entry-header]]:pt-0! has-[[data-group-shell]]:flex has-[[data-group-shell]]:grow">
        {account && remoteSignOut ? <RemoteSignOut finish={account.finishRemoteSignOut} /> : <Outlet />}
      </main>
    </div>
  );
}

function RemoteSignOut({ finish }: { finish: () => void }) {
  const { pathname, search, hash } = useLocation();
  const atLogin = pathname === "/login" && search === "" && hash === "";
  useEffect(() => {
    if (atLogin) finish();
  }, [atLogin, finish]);
  return atLogin ? null : <Navigate replace to="/login" />;
}

function Welcome() {
  const account = useAccount();
  const [destination, setDestination] = useState<string | null | undefined>(undefined);
  useEffect(() => {
    if (!account || account.account?.kind !== "registered") return;
    let active = true;
    const userId = account.account.user.userId;
    void account.api.groups().then((groups) => {
      const activeGroups = groups.filter((group) => group.status === "active");
      const rememberedId = readLastGroup(userId);
      const remembered = rememberedId === null ? undefined : activeGroups.find((group) => group.id === rememberedId);
      const byJoinedAt = (left: (typeof activeGroups)[number], right: (typeof activeGroups)[number]) => {
        const leftJoinedAt = left.joinedAt ?? "\uffff";
        const rightJoinedAt = right.joinedAt ?? "\uffff";
        const joinedAt = leftJoinedAt.localeCompare(rightJoinedAt);
        return joinedAt === 0 ? left.id.localeCompare(right.id) : joinedAt;
      };
      const shared = activeGroups.filter((group) => group.kind === "shared").sort(byJoinedAt)[0];
      const personal = activeGroups.filter((group) => group.kind === "personal").sort(byJoinedAt)[0];
      const selected = remembered ?? shared ?? personal ?? null;
      if (active) {
        if (selected !== null) writeLastGroup(userId, selected.id);
        setDestination(selected === null ? null : `/groups/${encodeURIComponent(selected.id)}`);
      }
    }).catch(() => { if (active) setDestination(null); });
    return () => { active = false; };
  }, [account]);
  if (typeof destination === "string") return <Navigate replace to={destination} />;
  if (destination === undefined && account?.account?.kind === "registered") return null;
  return (
    <RegistrationScreen title="ライブの予定を、仲間と。" header={<ConcertArtEntryHeader title="ライブの予定を、仲間と。" description="公演やチケットの予定を共有できます。" homeLink={false} />}>
      <Button asChild className="w-full"><Link to="/login">ログインへ</Link></Button>
    </RegistrationScreen>
  );
}

function LegacyGroupHome() {
  const { groupId } = useParams();
  const [params] = useSearchParams();
  const stub = params.get("stub");
  if (groupId !== undefined && stub !== null && stub !== "") {
    return <Navigate replace to={`/groups/${encodeURIComponent(groupId)}/concerts/${encodeURIComponent(stub)}`} />;
  }
  if (params.has("album")) {
    return <Navigate replace to="/me/attendances?tab=past" state={groupId === undefined ? null : myGroupNavigationState(groupId)} />;
  }
  return <GroupHome />;
}

function RequireSession() {
  const { pathname, search, hash } = useLocation();
  const session = useSession();
  const account = useAccount();
  if (session !== null) return <Outlet />;
  if (typeof window === "undefined" || account?.loading) return <Login />;
  const returnTo = safeLoginReturnPath(pathname + search + hash, window.location.origin);
  const loginSearch = returnTo === null ? "" : new URLSearchParams({ returnTo }).toString();
  return (
    <>
      <Login />
      <Navigate replace to={{ pathname: "/login", search: loginSearch }} />
    </>
  );
}

function NotFound() {
  return (
    <RegistrationScreen title="ページが見つかりません" header={<ConcertArtEntryHeader title="ページが見つかりません" />}>
      <Button asChild variant="outline"><Link to="/">トップへ戻る</Link></Button>
    </RegistrationScreen>
  );
}

export const appRoutes: RouteObject[] = [{
  element: <AppLayout />,
  children: [
    { index: true, element: <Welcome /> },
    { path: "login", element: <Login /> },
    { path: "join", element: <Join /> },
    { path: "setup", element: <Setup /> },
    { path: "recover/:token", element: <Recovery /> },
    {
      path: "groups/:groupId",
      element: <RequireSession />,
      children: [
        { index: true, element: <LegacyGroupHome /> },
        { path: "members", element: <MembersAndInvites /> },
        { path: "held-reminders", element: <HeldReminders /> },
        { path: "concerts", element: <ConcertList /> },
        {
          path: "concerts/:concertId",
          children: [
            { index: true, element: <ConcertDetail /> },
            { path: "edit", element: <ConcertEdit /> },
            { path: "setlist", element: <SetlistScreen /> },
            { path: "merch", element: <MerchList /> },
            { path: "merch-drafts/new", element: <MerchDraftRoute /> },
            { path: "merch/buy", element: <MerchBuyListScreen /> },
            { path: "merch-drafts/:draftId", element: <MerchDraftRoute /> },
            { path: "merch/requested", element: <MerchRequestedListRoute /> },
          ],
        },
        { path: "ticket-applications/new", element: <NewTicketApplicationScreen /> },
        { path: "ticket-applications/:applicationId", element: <TicketApplicationScreen /> },
        { path: "attendances/:attendanceId/record", element: <AttendanceRecordScreen /> },
        { path: "concert-drafts/new", element: <ConcertDraftScreen /> },
        { path: "concert-drafts/:draftId", element: <ConcertDraftScreen /> },
        { path: "account", element: <AccountSettings /> },
        { path: "push", element: <PushDevices /> },
        { path: "first-run", element: <FirstRun /> },
        { path: "*", element: <NotFound /> },
      ],
    },
    {
      path: "me",
      element: <RequireSession />,
      children: [
        { path: "attendances", element: <AttendanceList /> },
        { path: "artist-summary", element: <ArtistSummary /> },
        { path: "*", element: <NotFound /> },
      ],
    },
    { path: "*", element: <NotFound /> },
  ],
}];

export function AppRoutes() {
  return useRoutes(appRoutes);
}
