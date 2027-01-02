import termsMarkdown from "../../../../docs/legal/terms.md?raw";
import privacyMarkdown from "../../../../docs/legal/privacy-policy.md?raw";
import { Fragment, useCallback, useEffect, useRef, useState } from "react";
import type { ReactNode } from "react";
import { Link } from "react-router";
import { BackButton } from "../components/ui/back-button";
import { useAccount } from "./account-provider";
import { HistoryBackButton } from "./history-back-button";
import { RegistrationScreen } from "./registration-screen";

type LegalBlock =
  | { type: "heading"; text: string }
  | { type: "paragraph"; text: string }
  | { type: "list"; items: string[] }
  | { type: "table"; headers: string[]; rows: string[][] };

function tableCells(line: string) {
  return line.trim().replace(/^\|/u, "").replace(/\|$/u, "").split("|").map((cell) => cell.trim());
}

function tableSeparator(cells: string[]) {
  return cells.length > 0 && cells.every((cell) => /^:?-{3,}:?$/u.test(cell));
}

export function parseLegalMarkdown(markdown: string): LegalBlock[] {
  const lines = markdown.replace(/\r\n/gu, "\n").split("\n");
  const blocks: LegalBlock[] = [];
  for (let index = 1; index < lines.length; index += 1) {
    const line = lines[index] ?? "";
    const trimmed = line.trim();
    if (trimmed === "" || trimmed.startsWith("状態：")) continue;
    if (trimmed.startsWith("## ")) {
      blocks.push({ type: "heading", text: trimmed.slice(3) });
      continue;
    }
    if (trimmed.startsWith("- ")) {
      const items = [trimmed.slice(2)];
      while (index + 1 < lines.length && (lines[index + 1] ?? "").trim().startsWith("- ")) {
        index += 1;
        items.push((lines[index] ?? "").trim().slice(2));
      }
      blocks.push({ type: "list", items });
      continue;
    }
    if (trimmed.startsWith("|")) {
      const rows: string[][] = [];
      let headers: string[] | null = null;
      while (index < lines.length && (lines[index] ?? "").trim().startsWith("|")) {
        const cells = tableCells(lines[index] ?? "");
        if (!tableSeparator(cells)) {
          if (headers === null) headers = cells;
          else rows.push(cells);
        }
        index += 1;
      }
      index -= 1;
      if (headers !== null && rows.length > 0) blocks.push({ type: "table", headers, rows });
      continue;
    }
    blocks.push({ type: "paragraph", text: trimmed });
  }
  return blocks;
}

type OperatorNameLoader = () => Promise<string | null>;
type OperatorNameState = {
  status: "loading" | "ready" | "error";
  name: string | null;
  reload: () => void;
};

function useOperatorName(operatorNameLoader?: OperatorNameLoader): OperatorNameState {
  const api = useAccount()?.api;
  const request = useRef(0);
  const [state, setState] = useState<{ status: "loading" | "ready" | "error"; name: string | null }>({ status: "loading", name: null });
  const load = useCallback(async () => {
    if (operatorNameLoader !== undefined) return operatorNameLoader();
    if (api === undefined) throw new Error("operator API unavailable");
    return (await api.legalOperator()).name;
  }, [api, operatorNameLoader]);
  const reload = useCallback(() => {
    const current = ++request.current;
    setState({ status: "loading", name: null });
    void load().then((name) => {
      if (current === request.current) setState({ status: "ready", name });
    }).catch(() => {
      if (current === request.current) setState({ status: "error", name: null });
    });
  }, [load]);
  useEffect(() => {
    reload();
    return () => {
      request.current += 1;
    };
  }, [reload]);
  return { ...state, reload };
}

function OperatorValue({ operator }: { operator: OperatorNameState }) {
  if (operator.status === "loading") {
    return <>
      <span aria-hidden="true" className="invisible">読み込んでいます</span>
      <span className="sr-only">読み込んでいます</span>
    </>;
  }
  if (operator.status === "error" || operator.name === null) {
    return <>
      <span className="text-destructive">読み込めませんでした</span>
      <button
        type="button"
        onClick={operator.reload}
        className="ml-2 rounded font-bold text-accent-ink underline underline-offset-2 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
      >再読み込み</button>
    </>;
  }
  return <>{operator.name}</>;
}

function renderTextWithOperator(text: string, operator: OperatorNameState, keyPrefix: string) {
  const pieces = text.split("【運営者の氏名】");
  return pieces.map((piece, index) => (
    <Fragment key={`${keyPrefix}-${index}`}>
      {piece}
      {index < pieces.length - 1 && <OperatorValue operator={operator} />}
    </Fragment>
  ));
}

const legalLinkClass = "rounded font-bold text-accent-ink underline underline-offset-2 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring";

function renderInline(text: string, operator: OperatorNameState, keyPrefix: string, onOpenPrivacy?: () => void): ReactNode[] {
  const nodes: ReactNode[] = [];
  const linkPattern = /\[([^\]]+)\]\(([^)]+)\)/gu;
  let cursor = 0;
  let linkIndex = 0;
  for (const match of text.matchAll(linkPattern)) {
    const index = match.index;
    nodes.push(...renderTextWithOperator(text.slice(cursor, index), operator, `${keyPrefix}-text-${linkIndex}`));
    const [label, href] = [match[1] ?? "", match[2] ?? ""];
    if (href === "privacy-policy.md") {
      nodes.push(onOpenPrivacy === undefined
        ? <Link key={`${keyPrefix}-privacy-${linkIndex}`} to="/privacy" className={legalLinkClass}>{label}</Link>
        : <button key={`${keyPrefix}-privacy-${linkIndex}`} type="button" onClick={onOpenPrivacy} className={legalLinkClass}>{label}</button>);
    } else {
      nodes.push(<Fragment key={`${keyPrefix}-link-${linkIndex}`}>{label}</Fragment>);
    }
    cursor = index + match[0].length;
    linkIndex += 1;
  }
  nodes.push(...renderTextWithOperator(text.slice(cursor), operator, `${keyPrefix}-text-last`));
  return nodes;
}

function LegalBlockView({ block, blockIndex, operator, onOpenPrivacy }: {
  block: LegalBlock;
  blockIndex: number;
  operator: OperatorNameState;
  onOpenPrivacy?: () => void;
}) {
  const keyPrefix = `block-${blockIndex}`;
  if (block.type === "heading") {
    return <h2 className="pt-3 text-[18px] font-bold leading-6 first:pt-0">{renderInline(block.text, operator, keyPrefix, onOpenPrivacy)}</h2>;
  }
  if (block.type === "paragraph") {
    return <p className="text-[15px] leading-7 text-muted-foreground">{renderInline(block.text, operator, keyPrefix, onOpenPrivacy)}</p>;
  }
  if (block.type === "list") {
    return <ul className="list-disc space-y-2 pl-5 text-[15px] leading-7 text-muted-foreground marker:text-muted-foreground">
      {block.items.map((item, itemIndex) => <li key={`${itemIndex}-${item}`}>{renderInline(item, operator, `${keyPrefix}-item-${itemIndex}`, onOpenPrivacy)}</li>)}
    </ul>;
  }
  return <div className="space-y-3">
    {block.rows.map((row, rowIndex) => {
      const title = row[0] ?? "";
      return <section data-legal-table-card="" key={`${rowIndex}-${title}`} className="rounded-2xl bg-card p-4">
        <h3 className="text-[15px] font-bold leading-6"><span className="sr-only">{`${block.headers[0] ?? ""}：`}</span>{renderInline(title, operator, `${keyPrefix}-row-${rowIndex}-title`, onOpenPrivacy)}</h3>
        <dl className="mt-3 space-y-3">
          {block.headers.slice(1).map((header, headerIndex) => {
            const value = row[headerIndex + 1] ?? "";
            return <div key={`${headerIndex}-${header}`}>
              <dt className="text-[11.5px] font-bold leading-5">{header}</dt>
              <dd className="mt-1 text-[15px] leading-6 text-muted-foreground">
                {renderInline(value, operator, `${keyPrefix}-row-${rowIndex}-cell-${headerIndex}`, onOpenPrivacy)}
              </dd>
            </div>;
          })}
        </dl>
      </section>;
    })}
  </div>;
}

function LegalHeader({ title, onBack }: { title: string; onBack?: () => void }) {
  const headingRef = useRef<HTMLHeadingElement | null>(null);
  useEffect(() => {
    headingRef.current?.focus();
  }, [title]);
  return <div data-entry-header="" className="flex items-center gap-4">
    {onBack === undefined ? <HistoryBackButton fallback="/" replaceFallback /> : <BackButton onClick={onBack} />}
    <div className="min-w-0">
      <h1 ref={headingRef} tabIndex={-1} className="text-lg font-bold text-balance wrap-anywhere [line-break:strict] focus-visible:outline-none">{title}</h1>
    </div>
  </div>;
}

const legalDocuments = {
  terms: { title: "利用規約", markdown: termsMarkdown },
  privacy: { title: "プライバシーポリシー", markdown: privacyMarkdown },
} as const;

export type LegalDocumentKind = keyof typeof legalDocuments;

export function LegalDocumentScreen({ kind, onBack, onOpenPrivacy, operatorNameLoader }: {
  kind: LegalDocumentKind;
  onBack?: () => void;
  onOpenPrivacy?: () => void;
  operatorNameLoader?: OperatorNameLoader;
}) {
  const document = legalDocuments[kind];
  const operator = useOperatorName(operatorNameLoader);
  const blocks = parseLegalMarkdown(document.markdown);
  return (
    <RegistrationScreen title={document.title} header={<LegalHeader title={document.title} onBack={onBack} />}>
      <article data-legal-document={kind} className="min-w-0 space-y-5 wrap-anywhere [line-break:strict]">
        {blocks.map((block, blockIndex) => (
          <LegalBlockView key={`${blockIndex}-${block.type}`} block={block} blockIndex={blockIndex} operator={operator} onOpenPrivacy={onOpenPrivacy} />
        ))}
      </article>
    </RegistrationScreen>
  );
}

export function Terms() {
  return <LegalDocumentScreen kind="terms" />;
}

export function Privacy() {
  return <LegalDocumentScreen kind="privacy" />;
}
