// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ConcertShelf } from "../../src/app/concert-shelf";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("concert shelf", () => {
  it("links cards without a record to the record form and cards with a record to the concert", () => {
    vi.spyOn(Date, "now").mockReturnValue(Date.parse("2027-01-01T12:00:00+09:00"));
    render(
      <MemoryRouter>
        <ConcertShelf
          groupId="band"
          attendances={[
            {
              attendanceId: "attendance-no-record",
              title: "No Record Live",
              date: "2026-12-20",
              concertId: "concert-no-record",
              hasRecord: false,
              artistColor: null,
            },
            {
              attendanceId: "attendance-recorded",
              title: "Recorded Live",
              date: "2026-12-21",
              concertId: "concert-recorded",
              hasRecord: true,
              artistColor: null,
            },
          ]}
        />
      </MemoryRouter>,
    );

    const noRecord = screen.getByRole("link", { name: /No Record Live/u });
    expect(noRecord.getAttribute("href")).toBe("/groups/band/attendances/attendance-no-record/record");
    expect(noRecord.textContent).toContain("記録を書く");
    expect(noRecord.querySelector("[data-slot=concert-art-fade]")).not.toBeNull();

    const recorded = screen.getByRole("link", { name: /Recorded Live/u });
    expect(recorded.getAttribute("href")).toBe("/groups/band/concerts/concert-recorded");
    expect(recorded.textContent).toContain("行った");
  });
});
