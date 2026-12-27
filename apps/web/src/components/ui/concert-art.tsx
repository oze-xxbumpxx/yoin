import type { ReactNode, Ref } from "react";
import { cn } from "./utils";
import { WaveformLogo } from "./waveform-logo";
import sunsetSquareUrl from "../../assets/artwork/1-sunset-square.svg";
import sunsetWideUrl from "../../assets/artwork/1-sunset-wide.svg";
import orbitSquareUrl from "../../assets/artwork/2-orbit-square.svg";
import orbitWideUrl from "../../assets/artwork/2-orbit-wide.svg";
import bloomSquareUrl from "../../assets/artwork/3-bloom-square.svg";
import bloomWideUrl from "../../assets/artwork/3-bloom-wide.svg";
import jadeSquareUrl from "../../assets/artwork/4-jade-square.svg";

export type ConcertArtworkId = "sunset" | "orbit" | "bloom" | "jade";
export type ConcertArtShape = "banner" | "card" | "thumbnail" | "hero";

type ConcertArtOrientation = "wide" | "square";

const artworkUrls: Record<ConcertArtworkId, Partial<Record<ConcertArtOrientation, string>>> = {
  sunset: { wide: sunsetWideUrl, square: sunsetSquareUrl },
  orbit: { wide: orbitWideUrl, square: orbitSquareUrl },
  bloom: { wide: bloomWideUrl, square: bloomSquareUrl },
  jade: { square: jadeSquareUrl },
};

const artworkOrder: ConcertArtworkId[] = ["sunset", "orbit", "bloom", "jade"];
const artworkHues: Record<ConcertArtworkId, number> = {
  sunset: 22,
  orbit: 200,
  bloom: 315,
  jade: 150,
};

const shapeClasses: Record<ConcertArtShape, string> = {
  banner: "h-[140px] w-full rounded-2xl",
  card: "aspect-[2/1] w-full rounded-t-[14px]",
  thumbnail: "size-14 rounded-[10px]",
  hero: "h-32 w-full rounded-2xl",
};

export const concertArtTextOverlay = "linear-gradient(45deg, rgb(0 0 0 / 88%) 0%, rgb(0 0 0 / 76%) 42%, rgb(0 0 0 / 0%) 72%)";

function orientationForShape(shape: ConcertArtShape): ConcertArtOrientation {
  return shape === "thumbnail" ? "square" : "wide";
}

function colorHue(color: string): number | null {
  const match = /^#([0-9a-f]{3}|[0-9a-f]{6})$/iu.exec(color.trim());
  if (match === null) return null;
  const hex = match[1].length === 3 ? Array.from(match[1], (digit) => digit + digit).join("") : match[1];
  const red = Number.parseInt(hex.slice(0, 2), 16) / 255;
  const green = Number.parseInt(hex.slice(2, 4), 16) / 255;
  const blue = Number.parseInt(hex.slice(4, 6), 16) / 255;
  const maximum = Math.max(red, green, blue);
  const minimum = Math.min(red, green, blue);
  const delta = maximum - minimum;
  if (delta === 0) return null;
  const hue = maximum === red
    ? 60 * (((green - blue) / delta) % 6)
    : maximum === green
      ? 60 * ((blue - red) / delta + 2)
      : 60 * ((red - green) / delta + 4);
  return (hue + 360) % 360;
}

function hueDistance(first: number, second: number) {
  const distance = Math.abs(first - second) % 360;
  return Math.min(distance, 360 - distance);
}

export function concertArtworkForColor(color: string, shape: ConcertArtShape = "thumbnail"): ConcertArtworkId {
  const orientation = orientationForShape(shape);
  const available = artworkOrder.filter((artwork) => artworkUrls[artwork][orientation] !== undefined);
  const hue = colorHue(color);
  if (hue === null) return available[0];
  return available.reduce((selected, artwork) =>
    hueDistance(hue, artworkHues[artwork]) < hueDistance(hue, artworkHues[selected]) ? artwork : selected
  );
}

function concertArtworkUrl(artwork: ConcertArtworkId, shape: ConcertArtShape): string {
  const orientation = orientationForShape(shape);
  return artworkUrls[artwork][orientation] ?? artworkUrls[artwork].square ?? "";
}

export function ConcertArt({ artistColor, artwork, shape, overlay = false, fade = 0, className, imageClassName, children }: {
  artistColor?: string;
  artwork?: ConcertArtworkId;
  shape: ConcertArtShape;
  overlay?: boolean;
  /** 0から1。絵を余韻の薄れる先（#1c1c1c）へ近づける割合。文字は薄めない */
  fade?: number;
  className?: string;
  imageClassName?: string;
  children?: ReactNode;
}) {
  const selected = artwork ?? concertArtworkForColor(artistColor ?? "", shape);
  const squareCroppedWide = orientationForShape(shape) === "wide" && artworkUrls[selected].wide === undefined;
  return (
    <div data-slot="concert-art" data-artwork={selected} data-shape={shape} className={cn("relative isolate overflow-hidden bg-secondary", shapeClasses[shape], className)}>
      <img alt="" src={concertArtworkUrl(selected, shape)} draggable={false} className={cn("absolute inset-0 size-full object-cover", squareCroppedWide && "object-top", imageClassName)} />
      {fade > 0 && <div data-slot="concert-art-fade" aria-hidden="true" className="absolute inset-0 bg-[#1c1c1c]" style={{ opacity: fade }} />}
      {overlay && <div data-slot="concert-art-overlay" aria-hidden="true" className="absolute inset-0" style={{ background: concertArtTextOverlay }} />}
      {children !== undefined && children !== null ? <div className="relative z-10 size-full">{children}</div> : null}
    </div>
  );
}

export function ConcertArtEntryHeader({ title, homeLink = true, headingRef, eyebrow, description, artwork = "sunset" }: {
  title: string;
  homeLink?: boolean;
  headingRef?: Ref<HTMLHeadingElement>;
  eyebrow?: string;
  description?: string;
  artwork?: ConcertArtworkId;
}) {
  const logo = <WaveformLogo className="text-[32px] text-white" />;
  return (
    <div data-entry-header="" className="grid gap-6">
      <ConcertArt shape="hero" artwork={artwork} overlay>
        <div className="flex size-full items-end p-5">
          {homeLink
            ? <a href="/" aria-label="トップへ戻る" className="inline-flex min-h-11 items-end rounded-lg focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring">{logo}</a>
            : logo}
        </div>
      </ConcertArt>
      <div className="min-w-0">
        {eyebrow && <p className="mb-2 font-latin text-[11px] font-bold tracking-[0.14em] text-muted-foreground">{eyebrow}</p>}
        <h1 ref={headingRef} tabIndex={-1} className="text-2xl font-bold text-balance wrap-anywhere [line-break:strict] focus-visible:outline-none">{title}</h1>
        {description && <p className="mt-2 text-muted-foreground">{description}</p>}
      </div>
    </div>
  );
}
