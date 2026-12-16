// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createNavigationBlockerRegistry, NavigationBlocker, NavigationBlockerProvider } from "../../src/app/navigation-blocker";

afterEach(cleanup);

describe("CC15 navigation blocker for the Void router", () => {
  it("keeps a blocked navigation until it is reset or proceeded", () => {
    const registry = createNavigationBlockerRegistry();
    render(
      <NavigationBlockerProvider registry={registry}>
        <NavigationBlocker when>{(blocker) => (
          <section>
            <p>{blocker.state}</p>
            <button type="button" onClick={() => blocker.reset()}>この画面に残る</button>
            <button type="button" onClick={() => blocker.proceed()}>離れる</button>
          </section>
        )}</NavigationBlocker>
      </NavigationBlockerProvider>,
    );
    const navigation = vi.fn();

    let blocked = false;
    act(() => { blocked = registry.requestNavigation(navigation); });
    expect(blocked).toBe(true);
    expect(screen.getByText("blocked")).toBeTruthy();
    expect(navigation).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: "この画面に残る" }));
    expect(screen.getByText("unblocked")).toBeTruthy();
    expect(navigation).not.toHaveBeenCalled();

    act(() => { blocked = registry.requestNavigation(navigation); });
    expect(blocked).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: "離れる" }));
    expect(navigation).toHaveBeenCalledExactlyOnceWith();
  });

  it("does not block navigation while inactive", () => {
    const registry = createNavigationBlockerRegistry();
    render(
      <NavigationBlockerProvider registry={registry}>
        <NavigationBlocker when={false}>{(blocker) => <p>{blocker.state}</p>}</NavigationBlocker>
      </NavigationBlockerProvider>,
    );

    let blocked = true;
    act(() => { blocked = registry.requestNavigation(vi.fn()); });
    expect(blocked).toBe(false);
    expect(screen.getByText("unblocked")).toBeTruthy();
  });

  it("lets only the approved navigation through while proceeding", () => {
    const registry = createNavigationBlockerRegistry();
    render(
      <NavigationBlockerProvider registry={registry}>
        <NavigationBlocker when>{(blocker) => (
          <button type="button" onClick={() => blocker.proceed()}>離れる</button>
        )}</NavigationBlocker>
      </NavigationBlockerProvider>,
    );
    const first = vi.fn();

    act(() => { registry.requestNavigation(first); });
    fireEvent.click(screen.getByRole("button", { name: "離れる" }));
    expect(first).toHaveBeenCalledExactlyOnceWith();

    let blocked = true;
    act(() => { blocked = registry.requestNavigation(vi.fn()); });
    expect(blocked).toBe(false);
    act(() => { blocked = registry.requestNavigation(vi.fn()); });
    expect(blocked).toBe(true);
  });

  it("blocks again after a promised navigation fails", async () => {
    const registry = createNavigationBlockerRegistry();
    render(
      <NavigationBlockerProvider registry={registry}>
        <NavigationBlocker when>{(blocker) => (
          <button type="button" onClick={() => blocker.proceed()}>離れる</button>
        )}</NavigationBlocker>
      </NavigationBlockerProvider>,
    );
    let rejectNavigation: (reason?: unknown) => void = () => undefined;
    const completion = new Promise<void>((_resolve, reject) => { rejectNavigation = reject; });
    const navigation = vi.fn(() => completion);

    act(() => { registry.requestNavigation(navigation); });
    fireEvent.click(screen.getByRole("button", { name: "離れる" }));
    expect(navigation).toHaveBeenCalledExactlyOnceWith();
    act(() => { rejectNavigation(new Error("navigation failed")); });
    await act(async () => { await Promise.resolve(); });

    let blocked = false;
    act(() => { blocked = registry.requestNavigation(vi.fn()); });
    expect(blocked).toBe(true);
  });

});
