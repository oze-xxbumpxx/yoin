import { useQuery } from "@tanstack/react-query";
import { Link, useParams } from "react-router";
import { BackButton } from "../components/ui/back-button";
import { EmptyState } from "../components/ui/empty-state";
import { StatusBadge } from "../components/ui/status-badge";
import { cn } from "../components/ui/utils";
import type { StatusBadgeTone } from "../components/ui/status-badge";
import { appQueryKeys } from "./app-cache";
import { useCatalogApi } from "./concert-screen-utils";
import type { MerchPurchaseStatus, MerchRequestedItem } from "./merch-api";
import { formatMerchAmount, formatMerchItemQuantity, merchImagesPausedMessage, merchItemInitial } from "./merch-utils";
import { RegistrationError } from "./registration";
import { Notice, RegistrationScreen, registrationMessage } from "./registration-screen";
import { useSession } from "./session-provider";

const unpricedTotalMessage = "価格なしの品目は合計に入っていません";

type RequestedListContentProps = {
  items: MerchRequestedItem[];
  total: number;
  unpricedCount: number;
  imagesPaused: boolean;
};

function purchaseStatusLabel(status: MerchPurchaseStatus | null) {
  if (status === "bought") return "買えた";
  if (status === "sold_out") return "売り切れ";
  return "まだ";
}

function purchaseStatusTone(status: MerchPurchaseStatus | null): StatusBadgeTone {
  if (status === "bought") return "success";
  if (status === "sold_out") return "danger";
  return "neutral";
}

function requestedListErrorMessage(error: unknown) {
  if (error instanceof RegistrationError && error.code === "not_found") {
    return "公演が見つかりません。すでに削除されている可能性があります。";
  }
  return registrationMessage(error);
}

function MerchRequestedHeader({ groupId, concertId }: { groupId: string; concertId: string }) {
  const merchListPath = `/groups/${encodeURIComponent(groupId)}/concerts/${encodeURIComponent(concertId)}/merch`;
  return (
    <div className="flex items-center gap-4">
      <BackButton asChild>
        <Link to={merchListPath}><span aria-hidden="true" className="-mt-0.5 text-[26px] leading-none">‹</span></Link>
      </BackButton>
      <div className="min-w-0">
        <h1 tabIndex={-1} className="text-lg font-bold text-balance wrap-anywhere [line-break:strict] focus-visible:outline-none">頼んだ物</h1>
      </div>
    </div>
  );
}

function merchTotalWavePath(index: number) {
  const points: string[] = [];
  for (let y = 108; y >= -12; y -= 6) {
    const x = index * 14 - 78 + (108 - y) * 0.45 + Math.sin((y + index * 9) / 16) * 8;
    points.push(`${x.toFixed(1)} ${y}`);
  }
  return `M ${points.join(" L ")}`;
}

function MerchTotalWave() {
  return (
    <svg aria-hidden="true" viewBox="0 0 190 96" className="absolute inset-y-0 right-0 h-full w-[54%]" fill="none">
      {Array.from({ length: 16 }, (_, index) => {
        const color = index % 3 === 1 ? "#9E8BCB" : "#D88EC8";
        return (
          <path
            key={index}
            d={merchTotalWavePath(index)}
            stroke={color}
            strokeWidth="2.4"
            strokeLinecap="round"
            strokeDasharray="0.1 6"
            opacity={index < 2 ? 0.28 : 0.74}
          />
        );
      })}
    </svg>
  );
}

function MerchRequestedTotal({ total, unpricedCount }: { total: number; unpricedCount: number }) {
  return (
    <div className="grid gap-2">
      <div className="relative h-24 overflow-hidden rounded-2xl bg-[#24243C]">
        <MerchTotalWave />
        <div className="relative z-10 flex size-full flex-col justify-center px-4">
          <p className="text-[13px]">頼んだ物の合計</p>
          <p className="mt-1 font-latin text-[28px] leading-none font-bold">{formatMerchAmount(total)}</p>
        </div>
      </div>
      {unpricedCount > 0 && <p className="text-[12px] text-muted-foreground">{unpricedTotalMessage}</p>}
    </div>
  );
}

function MerchItemImage({ item, imagesPaused }: { item: MerchRequestedItem; imagesPaused: boolean }) {
  if (!imagesPaused && item.imageUrl !== null) {
    return <img src={item.imageUrl} alt={`${item.name}の写真`} className="size-[60px] shrink-0 rounded-xl bg-secondary object-cover" />;
  }
  return (
    <div aria-hidden="true" className="grid size-[60px] shrink-0 place-items-center rounded-xl bg-secondary text-xl font-bold text-muted-foreground">
      {merchItemInitial(item.name)}
    </div>
  );
}

function RequestedMerchRow({ item, imagesPaused, showDivider }: { item: MerchRequestedItem; imagesPaused: boolean; showDivider: boolean }) {
  return (
    <li className="px-4">
      <div className={cn("flex min-h-[84px] items-center gap-3 border-border py-3", showDivider && "border-b")}>
        <MerchItemImage item={item} imagesPaused={imagesPaused} />
        <div className="min-w-0 flex-1">
          <p className="flex min-w-0 items-baseline text-[15px] font-bold">
            <span className="line-clamp-2 min-w-0 wrap-anywhere">{item.name}</span>
            <span className="ml-1 shrink-0 font-latin">{formatMerchItemQuantity(item.quantity)}</span>
          </p>
          <div className="mt-2 flex min-w-0 items-center gap-5 text-[13px] text-muted-foreground">
            <span className="shrink-0">担当</span>
            {item.buyer === null
              ? <StatusBadge tone="accent">担当未定</StatusBadge>
              : <span className="truncate">{item.buyer.displayName}</span>}
          </div>
        </div>
        <div className="grid shrink-0 justify-items-end gap-2">
          <p className="whitespace-nowrap font-latin text-[15px] font-bold">{formatMerchAmount(item.amount)}</p>
          <StatusBadge tone={purchaseStatusTone(item.purchaseStatus)}>{purchaseStatusLabel(item.purchaseStatus)}</StatusBadge>
        </div>
      </div>
    </li>
  );
}


function RequestedListEmptyIcon() {
  return (
    <svg aria-hidden="true" className="size-11" fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" strokeWidth="1.8" viewBox="0 0 24 24">
      <path d="M6 8h12l-1 12H7L6 8Z" />
      <path d="M9 10V6a3 3 0 0 1 6 0v4" />
    </svg>
  );
}

function RequestedListContent({ items, total, unpricedCount, imagesPaused }: RequestedListContentProps) {
  return (
    <>
      <MerchRequestedTotal total={total} unpricedCount={unpricedCount} />
      {imagesPaused && (
        <p className="rounded-2xl bg-secondary px-4 py-3 text-[13px] text-muted-foreground">
          {merchImagesPausedMessage()}
        </p>
      )}
      <section aria-labelledby="requested-merch-heading" className="grid gap-4">
        <h2 id="requested-merch-heading" className="text-[15px] font-bold">自分が頼んだ物</h2>
        {items.length === 0
          ? <EmptyState icon={<RequestedListEmptyIcon />} title="頼んだ物は、まだありません" description="自分が頼んだ品目がここに並びます。" />
          : (
            <ul className="overflow-hidden rounded-2xl bg-card">
              {items.map((item, index) => (
                <RequestedMerchRow key={item.id} item={item} imagesPaused={imagesPaused} showDivider={index < items.length - 1} />
              ))}
            </ul>
          )}
      </section>
    </>
  );
}

export function MerchRequestedListRoute() {
  const session = useSession();
  return <MerchRequestedListContent key={session?.id ?? "pending"} />;
}

function MerchRequestedListContent() {
  const { groupId = "", concertId = "" } = useParams();
  const api = useCatalogApi();
  const session = useSession();
  const enabled = api !== null && session !== null && groupId !== "" && concertId !== "";
  const listQuery = useQuery({
    queryKey: appQueryKeys.merchList(session, groupId, concertId),
    retry: false,
    queryFn: async () => {
      if (api === null) throw new RegistrationError(0, "unauthenticated");
      try {
        return await api.merchList(groupId, concertId);
      } catch (error) {
        if (error instanceof RegistrationError && error.code === "not_found") return null;
        throw error;
      }
    },
    enabled,
  });
  const requestedQuery = useQuery({
    queryKey: appQueryKeys.merchMyRequests(session, groupId, concertId),
    retry: false,
    queryFn: () => {
      if (api === null) throw new RegistrationError(0, "unauthenticated");
      return api.myMerchRequests(groupId, concertId);
    },
    enabled,
  });
  const pending = api === null || listQuery.isPending || requestedQuery.isPending;
  const missing = listQuery.data === null;
  const error = missing ? null : listQuery.error ?? requestedQuery.error;

  return (
    <RegistrationScreen title="頼んだ物" group header={<MerchRequestedHeader groupId={groupId} concertId={concertId} />}>
      {pending && <p className="text-[13px] text-muted-foreground">読み込んでいます。</p>}
      {!pending && missing && <Notice message="公演が見つかりません。すでに削除されている可能性があります。" />}
      {!pending && !missing && error !== null && <Notice message={requestedListErrorMessage(error)} />}
      {!pending && !missing && error === null && listQuery.data != null && requestedQuery.data !== undefined && (
        <RequestedListContent
          items={requestedQuery.data.items}
          total={requestedQuery.data.total}
          unpricedCount={requestedQuery.data.unpricedCount}
          imagesPaused={listQuery.data.imagesPaused}
        />
      )}
    </RegistrationScreen>
  );
}
