// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { readFileSync } from "node:fs";
import { MemoryRouter } from "react-router";
import { afterEach, describe, expect, it, vi } from "vitest";
import { LegalDocumentScreen } from "../../src/app/legal";
import type { LegalDocumentKind } from "../../src/app/legal";

afterEach(cleanup);

const operatorName = "テスト運営者";
const markdownPaths: Record<LegalDocumentKind, string> = {
  terms: "docs/legal/terms.md",
  privacy: "docs/legal/privacy-policy.md",
};

function plainMarkdownText(text: string) {
  return text
    .replace(/\[([^\]]+)\]\(([^)]+)\)/gu, "$1")
    .replaceAll("【運営者の氏名】", operatorName);
}

function tableCells(line: string) {
  return line.trim().replace(/^\|/u, "").replace(/\|$/u, "").split("|").map((cell) => cell.trim());
}

function isTableSeparator(cells: string[]) {
  return cells.every((cell) => /^:?-{3,}:?$/u.test(cell));
}

function expectFileText(markdown: string, article: HTMLElement) {
  const lines = markdown.replace(/\r\n/gu, "\n").split("\n");
  let headingCount = 0;
  let listItemCount = 0;
  let tableRowCount = 0;
  let inTable = false;
  let tableHeaderRead = false;
  for (const [index, line] of lines.entries()) {
    const trimmed = line.trim();
    if (index === 0 || trimmed === "" || trimmed.startsWith("状態：")) {
      if (!trimmed.startsWith("|")) {
        inTable = false;
        tableHeaderRead = false;
      }
      continue;
    }
    if (trimmed.startsWith("|")) {
      const cells = tableCells(trimmed);
      if (isTableSeparator(cells)) continue;
      if (!inTable) {
        inTable = true;
        tableHeaderRead = false;
      }
      if (!tableHeaderRead) {
        tableHeaderRead = true;
      } else {
        tableRowCount += 1;
      }
      for (const cell of cells) {
        expect(article.textContent).toContain(plainMarkdownText(cell));
      }
      continue;
    }
    inTable = false;
    tableHeaderRead = false;
    if (trimmed.startsWith("## ")) headingCount += 1;
    if (trimmed.startsWith("- ")) listItemCount += 1;
    const text = trimmed.replace(/^## /u, "").replace(/^- /u, "");
    expect(article.textContent).toContain(plainMarkdownText(text));
  }
  return { headingCount, listItemCount, tableRowCount };
}

function renderLegal(kind: LegalDocumentKind, loadOperatorName: () => Promise<string | null> = async () => operatorName) {
  return render(
    <MemoryRouter>
      <LegalDocumentScreen kind={kind} operatorNameLoader={loadOperatorName} />
    </MemoryRouter>,
  );
}

describe("legal document screens", () => {
  it.each(["terms", "privacy"] as const)("shows the %s markdown text without its file title or status line", async (kind) => {
    const { container } = renderLegal(kind);
    await waitFor(() => expect(container.textContent).toContain(operatorName));
    const article = container.querySelector<HTMLElement>(`article[data-legal-document="${kind}"]`);
    expect(article).not.toBeNull();
    if (article === null) return;
    const markdown = readFileSync(markdownPaths[kind], "utf8");
    const counts = expectFileText(markdown, article);
    expect(article.querySelectorAll("h2")).toHaveLength(counts.headingCount);
    expect(article.querySelectorAll("li")).toHaveLength(counts.listItemCount);
    expect(article.textContent).not.toContain("状態：");
    expect(article.textContent).not.toContain("（下書き）");
    expect(article.textContent).toContain("制定日：2026-12-29");
  });

  it("renders every privacy table row as one card instead of a table", async () => {
    const { container } = renderLegal("privacy");
    await waitFor(() => expect(container.textContent).toContain(operatorName));
    const article = container.querySelector<HTMLElement>('article[data-legal-document="privacy"]');
    expect(article).not.toBeNull();
    if (article === null) return;
    const counts = expectFileText(readFileSync(markdownPaths.privacy, "utf8"), article);
    expect(article.querySelector("table")).toBeNull();
    expect(article.querySelectorAll("[data-legal-table-card]")).toHaveLength(counts.tableRowCount);
    expect(counts.tableRowCount).toBeGreaterThan(0);
  });

  it("keeps only screen-reader text and reserved space while the operator name is loading", () => {
    const pending = new Promise<string | null>(() => undefined);
    const { container } = renderLegal("terms", async () => pending);

    const reserved = Array.from(container.querySelectorAll('span[aria-hidden="true"]')).find((element) => element.textContent === "読み込んでいます");
    expect(reserved?.className).toContain("invisible");
    expect(reserved?.textContent).toBe("読み込んでいます");
    expect(container.querySelector("span.sr-only")?.textContent).toBe("読み込んでいます");
    expect(container.querySelector("span.text-muted-foreground")).toBeNull();
  });

  it("shows a reload action for a missing operator name and for a load failure", async () => {
    for (const load of [async () => null, async () => { throw new Error("unavailable"); }] as const) {
      renderLegal("terms", load);
      expect(await screen.findByText("読み込めませんでした")).toBeTruthy();
      expect(screen.getByRole("button", { name: "再読み込み" })).toBeTruthy();
      cleanup();
    }
  });

  it("reloads the operator name after a failure", async () => {
    const load = vi.fn<() => Promise<string | null>>()
      .mockRejectedValueOnce(new Error("unavailable"))
      .mockResolvedValueOnce(operatorName);
    renderLegal("terms", load);
    fireEvent.click((await screen.findByRole("button", { name: "再読み込み" })));
    await waitFor(() => expect(screen.getByText((content, element) => element?.tagName === "P" && content.includes(operatorName))).toBeTruthy());
    expect(load).toHaveBeenCalledTimes(2);
  });
});
