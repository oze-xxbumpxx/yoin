// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { ConcertArt, ConcertArtEntryHeader, concertArtTextOverlay, concertArtworkForColor } from "../../../src/components/ui/concert-art";
import type { ConcertArtShape } from "../../../src/components/ui/concert-art";

const artistColors = [
  "#C2185B", "#1565C0", "#2E7D32", "#6A1B9A", "#E65100", "#00838F",
  "#AD1457", "#283593", "#558B2F", "#4527A0", "#BF360C", "#00695C",
] as const;

function linearChannel(value: number) {
  return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
}

function whiteContrastOnBlackOverlay(alpha: number) {
  const composite = 1 - alpha;
  const luminance = linearChannel(composite);
  return (1 + 0.05) / (luminance + 0.05);
}

afterEach(cleanup);

describe("ConcertArt", () => {
  it("chooses the same artwork for the same artist color and uses all four artworks across the twelve colors", () => {
    const selections = artistColors.map((color) => concertArtworkForColor(color, "thumbnail"));
    expect(selections).toEqual(["bloom", "orbit", "jade", "bloom", "sunset", "orbit", "bloom", "orbit", "jade", "orbit", "sunset", "jade"]);
    expect(artistColors.every((color, index) => concertArtworkForColor(color, "thumbnail") === selections[index])).toBe(true);
    expect(concertArtworkForColor("#E65100", "thumbnail")).toBe("sunset");
    expect(concertArtworkForColor("#1565C0", "thumbnail")).toBe("orbit");
    expect(concertArtworkForColor("#C2185B", "thumbnail")).toBe("bloom");
    expect(concertArtworkForColor("#2E7D32", "thumbnail")).toBe("jade");
  });

  it.each(["banner", "card", "thumbnail", "hero"] as ConcertArtShape[])("renders the %s shape", (shape) => {
    const { container } = render(<ConcertArt artistColor="#E65100" shape={shape} />);
    const art = container.querySelector("[data-slot=concert-art]");
    const image = container.querySelector("img");
    const shapeClass = { banner: "h-[140px]", card: "aspect-[2/1]", thumbnail: "size-14", hero: "h-32" }[shape];
    expect(art?.getAttribute("data-shape")).toBe(shape);
    expect(art?.className).toContain(shapeClass);
    expect(image?.getAttribute("src")).toContain(shape === "thumbnail" ? "1-sunset-square.svg" : "1-sunset-wide.svg");
    expect(image?.getAttribute("src")).not.toMatch(/^https?:/u);
  });

  it("uses square artwork for thumbnails and keeps jade out of generated wide artwork", () => {
    const square = render(<ConcertArt artistColor="#2E7D32" shape="thumbnail" />);
    expect(square.container.querySelector("[data-artwork=jade]")).not.toBeNull();
    expect(square.container.querySelector("img")?.getAttribute("src")).toContain("4-jade-square.svg");
    square.unmount();

    const wide = render(<ConcertArt artistColor="#2E7D32" shape="banner" />);
    expect(wide.container.querySelector("[data-artwork=jade]")).toBeNull();
    expect(wide.container.querySelector("img")?.getAttribute("src")).toContain("-wide.svg");
  });

  it("can crop the jade square artwork for the recovery hero band", () => {
    const { container } = render(<ConcertArt artwork="jade" shape="hero" />);
    expect(container.querySelector("img")?.getAttribute("src")).toContain("4-jade-square.svg");
    expect(container.querySelector("img")?.className).toContain("object-cover");
    expect(container.querySelector("img")?.className).toContain("object-top");
  });

  it("marks the entry header for the app shell", () => {
    const { container } = render(<ConcertArtEntryHeader title="ログイン" />);
    expect(container.querySelector("[data-entry-header]")).not.toBeNull();
    expect(screen.getByRole("heading", { name: "ログイン" })).toBeTruthy();
    expect(screen.getByRole("link", { name: "トップへ戻る" }).getAttribute("href")).toBe("/");
  });

  it("keeps white overlay text at least 4.5:1 for artwork chosen from every artist color", () => {
    expect(concertArtTextOverlay).toContain("rgb(0 0 0 / 76%) 42%");
    expect(whiteContrastOnBlackOverlay(0.76)).toBeGreaterThanOrEqual(4.5);
    for (const color of artistColors) {
      const view = render(<ConcertArt artistColor={color} shape="banner" overlay><span className="text-white">公演</span></ConcertArt>);
      expect(view.container.querySelector("[data-slot=concert-art-overlay]")).not.toBeNull();
      expect(screen.getByText("公演").className).toContain("text-white");
      view.unmount();
    }
  });
});
