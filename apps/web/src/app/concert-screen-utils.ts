import { useAccount } from "./account-provider";
import { RegistrationError } from "./registration";
import { registrationMessage } from "./registration-screen";

export function useCatalogApi() {
  const account = useAccount();
  return account?.api ?? null;
}

export function concertErrorText(error: unknown) {
  if (error instanceof RegistrationError && error.code === "invalid_input" && error.errors.length > 0) {
    const labels = new Map([["title", "公演名"], ["date", "公演日"], ["venue", "会場"], ["artists", "アーティスト"]]);
    const paths = error.errors.map((entry) => labels.get(entry.path.split(".")[0] ?? "") ?? entry.path).filter((path) => path !== "");
    if (paths.length > 0) return `${Array.from(new Set(paths)).join("、")}を確かめてください。`;
  }
  return registrationMessage(error);
}
