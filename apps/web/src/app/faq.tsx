import { useEffect, useRef } from "react";
import { BackButton } from "../components/ui/back-button";
import { HistoryBackButton } from "./history-back-button";
import { RegistrationScreen } from "./registration-screen";

const description = "どの操作も元には戻せません。実行する前の画面で、消えるものと残るものを件数つきで確かめられます。";
const quickReferenceNote = "「行った公演の記録」は、公演日が操作の日（日本時間）か、それより前の公演に「行った」などの参戦を付けたものです。";

type QuickReference = {
  operation: string;
  actor: string;
  kept: string;
  lost: string;
};

const quickReferences: QuickReference[] = [
  {
    operation: "グループを抜ける・外す",
    actor: "本人（外すのはオーナー）",
    kept: "行った公演の記録、グループの公演やグッズ",
    lost: "自分のチケット申込すべて、これからの参戦",
  },
  {
    operation: "グループを解散する",
    actor: "オーナー",
    kept: "参戦を付けた人の、行った公演の記録",
    lost: "全員のチケット申込とこれからの参戦、グループの公演やグッズ",
  },
  {
    operation: "退会する",
    actor: "本人",
    kept: "ほかに人がいるグループの公演やグッズ",
    lost: "行った公演の記録を含む自分のデータ、自分だけのグループ",
  },
];

type FaqItem = {
  question: string;
  answer: string[];
};

type FaqSection = {
  title: string;
  items: FaqItem[];
};

const faqSections: FaqSection[] = [
  {
    title: "抜ける・外す",
    items: [
      {
        question: "グループを抜けるには、どうしますか。",
        answer: ["ホームの上にある「メンバー」の丸い印から「メンバーと招待」を開き、「グループの設定」の「グループを抜ける」を押します。"],
      },
      {
        question: "メンバーを外すには、どうしますか。",
        answer: ["オーナーが「メンバーと招待」で、その人の「管理」から「グループから外す」を選びます。"],
      },
      {
        question: "抜けた（外された）あと、何が見られますか。",
        answer: ["そのグループは、すぐに見ることも書き込むこともできなくなります。行った公演の記録は「自分」の参戦に残り、「以前のグループ」の印が付きます。公演名、日付、会場、アーティスト、セトリ、座席、ひとことを、本人だけが見られます。直すことはできません。同行者は名前が消え、人数だけが残ります。"],
      },
      {
        question: "参戦を付けていなかった過去の公演は、残りますか。",
        answer: ["残りません。手元に残したい公演は、抜ける前に参戦を付けてください。"],
      },
      {
        question: "チケットはどうなりますか。",
        answer: ["その人が申し込んだチケットの記録は、過去の分も含めて消え、まだ届いていない通知も止まります。ほかの人に渡す分の記録も一緒に消えるので、これからの公演の当選分がある場合は、確かめの画面の上に目立つように出ます。ほかの人の申込でその人に渡す予定だった分は、渡し先が空に戻ります。"],
      },
      {
        question: "グッズはどうなりますか。",
        answer: ["その人が頼んだグッズと書きかけの下書きは消えます。購入担当だった品目は、担当なしに戻ります。一覧に登録した品目と画像は残ります。"],
      },
      {
        question: "ほかの人の記録で、同行者になっていた場合はどうなりますか。",
        answer: ["名前が消えて、人数に数えられます。"],
      },
      {
        question: "オーナーでも抜けられますか。",
        answer: ["抜けられます。次のオーナーをメンバーから選んでください。ほかにメンバーがいないときは、抜ける代わりにグループを解散します。"],
      },
      {
        question: "外されたことは、本人に通知されますか。",
        answer: ["通知しません。そのグループを開くと「このグループは表示できません」と出ます。"],
      },
      {
        question: "もう一度入れますか。",
        answer: [
          "オーナーから招待リンクをもらえば入れます。メンバーを外すと、それまでの招待リンクはすべて使えなくなるので、新しいリンクが必要です。抜けた直後はリンクが使えないことがあります。そのときは、少し時間をおいてもう一度お試しください。",
          "入り直しても、消えたデータは戻りません。残っていた公演にもう一度参戦を付けると、記録が2件になります。要らないほうは、「以前のグループ」の記録を開いて「この公演の記録を消す」で消せます。",
        ],
      },
    ],
  },
  {
    title: "解散",
    items: [
      {
        question: "グループを解散すると、何が消えますか。",
        answer: ["公演、セトリ、ツアー、会場、アーティスト、チケット申込、グッズと画像、招待リンク、メンバーの一覧が消え、まだ届いていない通知も止まります。"],
      },
      {
        question: "思い出は残りますか。",
        answer: ["公演日が解散した日か、それより前の参戦は、付けた本人の「自分」に残ります。参戦を付けていなかった公演と、これからの公演は残りません。"],
      },
      {
        question: "間違えて解散しないようになっていますか。",
        answer: ["確かめの画面で、グループ名を入力するまで「解散する」は押せません。解散できるのはオーナーだけです。自分用グループは解散できません。"],
      },
    ],
  },
  {
    title: "退会",
    items: [
      {
        question: "退会するには、どうしますか。",
        answer: ["下の「自分」を開き、いちばん下の「退会する」を押します。確かめの画面で「退会する」と入力すると実行できます。"],
      },
      {
        question: "何が消えますか。",
        answer: ["アカウント、参戦と記録（以前のグループから残っていた分も含みます）、申し込んだチケット、頼んだグッズ、下書き、通知先、自分用グループが消えます。すべての端末でログアウトします。申し込んだチケットは、ほかの人に渡す分の記録も一緒に消えます。これからの公演の当選分があるときは、確かめの画面の上に目立つように出ます。"],
      },
      {
        question: "何が残りますか。",
        answer: ["ほかのメンバーがいるグループの公演、セトリ、登録済みの品目と画像は残ります。ほかの人の記録で同行者になっていた分は、人数だけが残ります。"],
      },
      {
        question: "オーナーのまま退会すると、グループはどうなりますか。",
        answer: ["いちばん前から参加しているメンバーが、次のオーナーになります。ほかにメンバーがいないグループは解散します。どうなるかは、確かめの画面にグループごとに出ます。"],
      },
      {
        question: "端末に保存したパスキーは消えますか。",
        answer: ["yoinからは消せないので、端末のパスワード管理に残ることがあります。残っていても、退会したアカウントにはログインできません。不要なら端末の設定から削除してください。"],
      },
      {
        question: "もう一度使えますか。",
        answer: ["招待リンクをもらえば、新しい利用者として登録できます。前のデータは戻りません。"],
      },
    ],
  },
  {
    title: "データの削除",
    items: [
      {
        question: "すぐに消えますか。",
        answer: ["受け付けるとすぐに使えなくなり、データの削除はそのあと自動で進みます。画面を閉じても大丈夫です。"],
      },
      {
        question: "完全に消えますか。",
        answer: ["データベースには、全体を過去の状態に戻すための履歴が最長7日間残ります。これは運営者が使うもので、利用者が削除を取り消すことはできません。このほか、戻したあとに削除をやり直すための記録を90日間残します。この記録に入るのは内部の番号と日時だけで、名前は入りません。"],
      },
    ],
  },
];

function FaqHeader({ onBack }: { onBack?: () => void }) {
  const headingRef = useRef<HTMLHeadingElement | null>(null);
  useEffect(() => {
    headingRef.current?.focus();
  }, []);
  return (
    <div className="flex items-center gap-4">
      {onBack === undefined
        ? <HistoryBackButton fallback="../account" replaceFallback />
        : <BackButton onClick={onBack} />}
      <div className="min-w-0">
        <h1 ref={headingRef} tabIndex={-1} className="text-lg font-bold text-balance wrap-anywhere [line-break:strict] focus-visible:outline-none">よくある質問</h1>
      </div>
    </div>
  );
}

function QuickReferenceCard({ item, index }: { item: QuickReference; index: number }) {
  const headingId = `faq-quick-reference-${index}`;
  return (
    <section aria-labelledby={headingId} className="rounded-2xl bg-card p-4">
      <div className="flex items-start justify-between gap-4">
        <h2 id={headingId} className="min-w-0 text-[15px] font-bold leading-6">{item.operation}</h2>
        <span className="shrink-0 pt-0.5 text-right text-[12px] leading-5 text-muted-foreground">{item.actor}</span>
      </div>
      <dl className="mt-3 space-y-2 text-[13px] leading-5">
        <div className="flex gap-3">
          <dt className="w-11 shrink-0 font-bold text-status-success">残る</dt>
          <dd className="min-w-0 flex-1">{item.kept}</dd>
        </div>
        <div className="flex gap-3">
          <dt className="w-11 shrink-0 font-bold text-destructive">消える</dt>
          <dd className="min-w-0 flex-1">{item.lost}</dd>
        </div>
      </dl>
    </section>
  );
}

function FaqQuestion({ item }: { item: FaqItem }) {
  return (
    <details className="group overflow-hidden rounded-2xl bg-card">
      <summary className="flex min-h-13 cursor-pointer list-none items-center gap-3 px-4 py-3 font-bold focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring [&::-webkit-details-marker]:hidden">
        <span className="min-w-0 flex-1 leading-6">{item.question}</span>
        <svg aria-hidden="true" viewBox="0 0 24 24" className="size-4 shrink-0 text-muted-foreground transition-transform group-open:rotate-180" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
          <path d="m6 9 6 6 6-6" />
        </svg>
      </summary>
      <div className="space-y-3 px-4 pb-4 text-[14px] leading-6 text-muted-foreground">
        {item.answer.map((paragraph) => <p key={paragraph}>{paragraph}</p>)}
      </div>
    </details>
  );
}

function FaqQuestions() {
  return (
    <div className="space-y-6">
      {faqSections.map((section) => {
        const headingId = `faq-section-${section.title}`;
        return (
          <section key={section.title} aria-labelledby={headingId} className="space-y-3">
            <h2 id={headingId} className="text-[15px] font-bold">{section.title}</h2>
            <div className="space-y-2">
              {section.items.map((item) => <FaqQuestion key={item.question} item={item} />)}
            </div>
          </section>
        );
      })}
    </div>
  );
}

export function FaqScreen({ onBack, groupNavActive }: { onBack?: () => void; groupNavActive?: "home" | "concerts" | "account" }) {
  return (
    <RegistrationScreen title="よくある質問" group groupNavActive={groupNavActive} header={<FaqHeader onBack={onBack} />}>
      <p className="text-[13px] leading-6 text-muted-foreground">{description}</p>
      <div className="space-y-3">
        {quickReferences.map((item, index) => <QuickReferenceCard key={item.operation} item={item} index={index} />)}
      </div>
      <p className="text-[12px] leading-5 text-muted-foreground">{quickReferenceNote}</p>
      <FaqQuestions />
    </RegistrationScreen>
  );
}

export function Faq() {
  return <FaqScreen groupNavActive="account" />;
}

export function FaqEntryLink({ disabled, onOpen }: { disabled: boolean; onOpen: () => void }) {
  return (
    <div className="text-center">
      <button
        type="button"
        disabled={disabled}
        onClick={onOpen}
        className="inline-flex min-h-11 items-center gap-1 rounded-lg px-3 font-bold text-accent-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring disabled:opacity-50"
      >
        よくある質問を見る
        <span aria-hidden="true" className="text-lg leading-none">›</span>
      </button>
    </div>
  );
}
