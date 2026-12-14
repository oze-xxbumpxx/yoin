import { useAccount } from "./account-provider";
import { RegistrationError } from "./registration";
import { registrationMessage } from "./registration-screen";

export function useCatalogApi() {
  const account = useAccount();
  return account?.api ?? null;
}

export const concertRowFields = ["title", "date", "doorsOpenAt", "startsAt", "officialUrl", "venue", "artists"] as const;
export type ConcertRowField = typeof concertRowFields[number];

const concertRowFieldLabels: Record<ConcertRowField, string> = {
  title: "公演名",
  date: "公演日",
  doorsOpenAt: "開場時刻",
  startsAt: "開演時刻",
  officialUrl: "公式サイトのURL",
  venue: "会場",
  artists: "アーティスト",
};

export function concertRowFieldLabel(field: ConcertRowField) {
  return concertRowFieldLabels[field];
}

export function concertRowFieldPath(path: string): { index: number | null; field: ConcertRowField } | null {
  const indexed = /^concerts\.(\d+)\.([^.]+)/u.exec(path);
  if (indexed !== null) {
    const field = indexed[2] as ConcertRowField;
    return concertRowFields.includes(field) ? { index: Number(indexed[1]), field } : null;
  }
  const direct = path.split(".")[0] as ConcertRowField;
  return concertRowFields.includes(direct) ? { index: null, field: direct } : null;
}

export function concertErrorText(error: unknown) {
  if (error instanceof RegistrationError && error.code === "invalid_input" && error.errors.length > 0) {
    const paths = error.errors.map((entry) => {
      const parsed = concertRowFieldPath(entry.path);
      if (parsed !== null) {
        const label = concertRowFieldLabel(parsed.field);
        return parsed.index === null ? label : `${parsed.index + 1}行目の${label}`;
      }
      return entry.path;
    }).filter((path) => path !== "");
    if (paths.length > 0) return `${Array.from(new Set(paths)).join("、")}を確かめてください。`;
  }
  return registrationMessage(error);
}
