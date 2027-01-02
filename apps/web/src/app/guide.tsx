import { Link } from "react-router";
import type { ReactNode } from "react";
import { Button } from "../components/ui/button";
import { RegistrationScreen } from "./registration-screen";

type GuideArtKind = "notification" | "concert" | "ticket" | "merch" | "record";

type GuideSection = {
  number: number;
  title: string;
  description: string;
  art: GuideArtKind;
  button: string;
  to: string;
};

const sections: GuideSection[] = [
  {
    number: 1,
    title: "通知を受け取る",
    description: "iPhoneでは、ホーム画面に追加してから通知を許可します。",
    art: "notification",
    button: "通知先を開く",
    to: "../push",
  },
  {
    number: 2,
    title: "公演を追加する",
    description: "1人が追加すると、グループのみんなに見えます。",
    art: "concert",
    button: "公演を追加する",
    to: "../concert-drafts/new",
  },
  {
    number: 3,
    title: "チケットの申込を追加する",
    description: "結果発表と受取開始の時刻、入金期限の前日と3時間前に通知します。",
    art: "ticket",
    button: "ホームを開く",
    to: "..",
  },
  {
    number: 4,
    title: "グッズを分担する",
    description: "欲しい数を入れて、当日に買う人を決めます。",
    art: "merch",
    button: "公演一覧を開く",
    to: "../concerts",
  },
  {
    number: 5,
    title: "終わったら記録を書く",
    description: "公演の画面で「行く」を押した公演が、ホームの棚に並びます。",
    art: "record",
    button: "公演一覧を開く",
    to: "../concerts",
  },
];

function GuideStepBadge({ number, className = "" }: { number: number; className?: string }) {
  return <span className={`guide-step-badge ${className}`}>{number}</span>;
}

function GuideArtFrame({ label, children }: { label?: string; children: ReactNode }) {
  return (
    <div aria-hidden="true" className="guide-art-frame mt-4">
      {label && <p className="guide-art-label">{label}</p>}
      {children}
    </div>
  );
}

function NotificationArt() {
  return (
    <GuideArtFrame label="通知先">
      <div className="relative mt-2 pr-3">
        <div className="guide-mark-ring grid min-h-11 place-items-center rounded-full bg-primary px-4 text-[13px] font-bold text-primary-foreground">この端末を登録する</div>
        <GuideStepBadge number={1} className="absolute -right-1 -top-2" />
      </div>
    </GuideArtFrame>
  );
}

function ConcertAddArt() {
  return (
    <GuideArtFrame label="公演">
      <div className="mt-2 flex min-h-10 items-center justify-end">
        <span className="guide-mark-ring rounded-full px-3 py-1.5 text-xs font-bold">＋ 公演を追加</span>
        <GuideStepBadge number={2} className="-ml-2 -mt-5" />
      </div>
      <div className="mt-3 space-y-2">
        <span className="guide-line w-4/5" />
        <span className="guide-line w-3/5" />
      </div>
    </GuideArtFrame>
  );
}

function TicketArt() {
  const stages = ["申込済み", "当選", "入金済み", "受取済み"];
  return (
    <GuideArtFrame>
      <div className="flex items-center justify-between gap-3">
        <span className="text-xs font-bold">いつもの4人</span>
        <span className="relative">
          <span className="guide-mark-ring rounded-full px-3 py-1.5 text-xs font-bold">＋ 申込を追加</span>
          <GuideStepBadge number={3} className="absolute -right-2 -top-2" />
        </span>
      </div>
      <ol className="mt-4 grid grid-cols-4 gap-1 text-center text-[11.5px] leading-4 text-muted-foreground">
        {stages.map((stage, index) => (
          <li key={stage}>
            <span className={`guide-ticket-step ${index < 2 ? "guide-ticket-step-done" : ""}`} />
            <span className="mt-1 block">{stage}</span>
          </li>
        ))}
      </ol>
    </GuideArtFrame>
  );
}

function MerchArt() {
  return (
    <GuideArtFrame label="公演の画面">
      <div className="relative mt-2 pr-3">
        <div className="guide-mark-ring flex min-h-10 items-center justify-between rounded-xl px-3 text-[13px] font-bold">
          グッズ
          <span aria-hidden="true">›</span>
        </div>
        <GuideStepBadge number={4} className="absolute -right-1 -top-2" />
      </div>
      <div className="mt-3 flex items-center justify-between text-xs">
        <span>Tシャツ</span>
        <span className="text-accent-ink">担当未定</span>
      </div>
    </GuideArtFrame>
  );
}

function RecordArt() {
  return (
    <GuideArtFrame label="行った公演">
      <div className="guide-mini-concert mt-2">
        <p className="font-latin text-[15px] font-extrabold text-white">FES 2026</p>
        <div className="mt-auto flex items-center justify-between gap-2">
          <span className="font-latin text-xs text-white">08.02</span>
          <span className="relative">
            <span className="guide-mark-ring rounded-full px-2.5 py-1 text-[11px] font-bold">記録を書く</span>
            <GuideStepBadge number={5} className="absolute -right-2 -top-2" />
          </span>
        </div>
      </div>
    </GuideArtFrame>
  );
}

function GuideArt({ kind }: { kind: GuideArtKind }) {
  if (kind === "notification") return <NotificationArt />;
  if (kind === "concert") return <ConcertAddArt />;
  if (kind === "ticket") return <TicketArt />;
  if (kind === "merch") return <MerchArt />;
  return <RecordArt />;
}

function GuideSectionCard({ section }: { section: GuideSection }) {
  const headingId = `guide-section-${section.number}`;
  return (
    <section aria-labelledby={headingId} className="rounded-2xl bg-card p-4">
      <div className="flex gap-3">
        <span aria-hidden="true" className="grid size-6 shrink-0 place-items-center rounded-full bg-primary font-latin text-xs font-extrabold text-primary-foreground">{section.number}</span>
        <div className="min-w-0">
          <h2 id={headingId} className="text-[15px] font-bold">{section.title}</h2>
          <p className="mt-1 text-[13px] leading-6 text-muted-foreground">{section.description}</p>
        </div>
      </div>
      <GuideArt kind={section.art} />
      <Button asChild variant="outline" className="mt-3 w-full">
        <Link to={section.to}>{section.button}</Link>
      </Button>
    </section>
  );
}

export function UserGuide() {
  return (
    <RegistrationScreen title="使い方" group groupNavActive="account" back="history" backFallback="../account">
      <div className="guide-screen grid gap-5">
        <div className="guide-hero">
          <p className="font-latin text-[11px] font-bold tracking-[0.14em] text-white/80">GUIDE</p>
          <p className="mt-3 text-[21px] font-bold leading-8 text-white">ライブの日まで、<br />仲間と準備する</p>
        </div>
        {sections.map((section) => <GuideSectionCard key={section.number} section={section} />)}
      </div>
    </RegistrationScreen>
  );
}
