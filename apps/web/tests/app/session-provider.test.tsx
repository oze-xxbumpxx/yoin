// @vitest-environment jsdom
import { useQuery } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { renderToString } from "react-dom/server";
import { afterEach, describe, expect, it } from "vitest";
import { SessionProvider, useSession } from "../../src/app/session-provider";
import { createSessionStore } from "../../src/app/session";
import type { Session } from "../../src/app/session";

afterEach(cleanup);

function Application({ session }: { session: Session }) {
  const [draft, setDraft] = useState("");
  const { data } = useQuery<string>({
    queryKey: session.queryKey("shared-group", "application"),
    enabled: false,
  });
  return (
    <>
      <input aria-label="申込の下書き" value={draft} onChange={(event) => setDraft(event.target.value)} />
      <p>{data ?? "申込なし"}</p>
    </>
  );
}

function Screen() {
  const session = useSession();
  return session === null ? <p>ログイン</p> : <Application session={session} />;
}

function StatefulShell() {
  const [draft, setDraft] = useState("");
  return (
    <>
      <input aria-label="画面の下書き" value={draft} onChange={(event) => setDraft(event.target.value)} />
      <Screen />
    </>
  );
}

describe("W01 draft and rendered cache isolation", () => {
  it("keeps the existing screen tree across session start and end", () => {
    const store = createSessionStore();
    render(<SessionProvider store={store}><StatefulShell /></SessionProvider>);
    const input = screen.getByRole("textbox", { name: "画面の下書き" });
    fireEvent.change(input, { target: { value: "残したい下書き" } });

    act(() => { store.startSession("member-a"); });
    expect(screen.getByRole("textbox", { name: "画面の下書き" })).toBe(input);
    expect(screen.getByDisplayValue("残したい下書き")).toBe(input);

    act(() => { store.stopSession(); });
    expect(screen.getByRole("textbox", { name: "画面の下書き" })).toBe(input);
    expect(screen.getByDisplayValue("残したい下書き")).toBe(input);
  });

  it("renders only the signed-out shell on the server, even with a populated store", () => {
    const store = createSessionStore();
    const session = store.startSession("member-a");
    session.queryClient.setQueryData(session.queryKey("shared-group", "application"), "Aの申込");
    const html = renderToString(<SessionProvider store={store}><Screen /></SessionProvider>);
    expect(html).toContain("ログイン");
    expect(html).not.toContain("Aの申込");
    expect(html).not.toContain("申込の下書き");
  });

  it("does not render A's draft or cached application after changing to B", () => {
    const store = createSessionStore();
    const first = store.startSession("member-a");
    first.queryClient.setQueryData(first.queryKey("shared-group", "application"), "Aの申込");
    render(<SessionProvider store={store}><Screen /></SessionProvider>);
    expect(screen.getByText("Aの申込")).toBeTruthy();
    fireEvent.change(screen.getByRole("textbox", { name: "申込の下書き" }), { target: { value: "Aの下書き" } });
    expect(screen.getByDisplayValue("Aの下書き")).toBeTruthy();

    act(() => { store.startSession("member-b"); });
    expect(screen.queryByText("Aの申込")).toBeNull();
    expect(screen.queryByDisplayValue("Aの下書き")).toBeNull();
    expect(screen.getByDisplayValue("")).toBe(screen.getByRole("textbox", { name: "申込の下書き" }));
    expect(screen.getByText("申込なし")).toBeTruthy();
    act(() => { store.stopSession(); });
    expect(screen.queryByRole("textbox")).toBeNull();
    expect(screen.getByText("ログイン")).toBeTruthy();
  });
});
