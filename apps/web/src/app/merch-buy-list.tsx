import { useQuery, useQueryClient } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { useParams } from "react-router";
import { useAccount } from "./account-provider";
import { appQueryKeys, merchInvalidationKeys } from "./app-cache";
import { Button } from "../components/ui/button";
import { EmptyState } from "../components/ui/empty-state";
import { useCatalogApi } from "./concert-screen-utils";
import type { MerchPurchaseItem, MerchPurchaseList, MerchPurchaseStatus } from "./merch-api";
import {
  formatMerchAmount,
  formatMerchItemQuantity,
  merchImagesPausedMessage,
  merchItemInitial,
} from "./merch-utils";
import { RegistrationError } from "./registration";
import { Notice, RegistrationScreen, registrationMessage, useAction } from "./registration-screen";
import { useSession } from "./session-provider";

const stalePurchaseMessage = "担当か品目が変わったため、印を付けられませんでした。最新の一覧を確かめてください。";

function purchaseStatusErrorMessage(error: unknown): string {
  if (error instanceof RegistrationError && (error.code === "not_found" || error.code === "forbidden")) return stalePurchaseMessage;
  return registrationMessage(error);
}

function purchaseListWithStatus(
  purchases: MerchPurchaseList,
  itemId: string,
  purchaseStatus: MerchPurchaseStatus | null,
): MerchPurchaseList {
  const items = purchases.items.map((item) => item.id === itemId ? { ...item, purchaseStatus } : item);
  const totalExcludingSoldOut = items.reduce((sum, item) => {
    if (item.purchaseStatus === "sold_out" || item.amount === null) return sum;
    return sum + item.amount;
  }, 0);
  return { ...purchases, items, totalExcludingSoldOut };
}

function requesterLabel(item: MerchPurchaseItem, currentUserId: string | null): string {
  if (item.requests.length === 0) return "内訳なし";
  return item.requests
    .map((entry) => `${entry.userId === currentUserId ? "自分" : entry.displayName} ${entry.quantity}`)
    .join("・");
}

const purchaseStatusChoices = [
  { value: "bought", label: "買えた", selectedClass: "border-transparent bg-status-success text-primary-foreground" },
  { value: "sold_out", label: "売り切れ", selectedClass: "border-transparent bg-status-danger text-primary-foreground" },
] as const;

function PurchaseStatusButtons({
  item,
  pending,
  onPress,
}: {
  item: MerchPurchaseItem;
  pending: boolean;
  onPress: (item: MerchPurchaseItem, value: MerchPurchaseStatus) => void;
}) {
  return (
    <div className="ml-auto flex min-w-0 flex-wrap justify-end gap-2">
      {purchaseStatusChoices.map((choice) => {
        const selected = item.purchaseStatus === choice.value;
        return (
          <button
            key={choice.value}
            type="button"
            aria-label={`${item.name}の${choice.label}`}
            aria-pressed={selected}
            className={`min-h-11 whitespace-nowrap rounded-full border px-3 text-[15px] font-bold transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring disabled:opacity-60 ${selected ? choice.selectedClass : "border-input bg-transparent text-foreground"}`}
            disabled={pending}
            onClick={() => onPress(item, choice.value)}
          >
            {choice.label}
          </button>
        );
      })}
    </div>
  );
}

function ItemImage({ item, imagePaused }: { item: MerchPurchaseItem; imagePaused: boolean }) {
  if (item.imageUrl === null) {
    return (
      <div aria-hidden="true" className="grid size-14 shrink-0 place-items-center rounded-xl bg-secondary text-xl font-bold text-muted-foreground">
        {merchItemInitial(item.name)}
      </div>
    );
  }
  if (imagePaused) {
    return (
      <div className="grid size-14 shrink-0 place-items-center rounded-xl bg-secondary px-1 text-center text-[11.5px] font-bold leading-tight text-muted-foreground">
        {merchImagesPausedMessage()}
      </div>
    );
  }
  return <img alt={`${item.name}の写真`} className="size-14 shrink-0 rounded-xl object-cover" src={item.imageUrl} />;
}

function BuyListEmptyIcon() {
  return (
    <svg aria-hidden="true" className="size-11" fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" strokeWidth="1.8" viewBox="0 0 24 24">
      <path d="M6 8h12l-1 12H7L6 8Z" />
      <path d="M9 10V6a3 3 0 0 1 6 0v4" />
    </svg>
  );
}

function EmptyBuyList() {
  return (
    <EmptyState
      description="購入を担当する品目がここに並びます。"
      icon={<BuyListEmptyIcon />}
      title="買う物は、まだありません"
    />
  );
}

function TotalArtwork() {
  return (
    <svg aria-hidden="true" className="absolute -right-8 top-0 h-full w-44 text-status-info opacity-30" fill="none" viewBox="0 0 176 160">
      <g stroke="currentColor" strokeDasharray="1 7" strokeLinecap="round" strokeWidth="5">
        <circle cx="126" cy="80" r="18" />
        <circle cx="126" cy="80" r="32" />
        <circle cx="126" cy="80" r="46" />
        <circle cx="126" cy="80" r="60" />
        <circle cx="126" cy="80" r="74" />
      </g>
    </svg>
  );
}

export function MerchBuyListScreen() {
  const session = useSession();
  return <MerchBuyListContent key={session?.id ?? "pending"} />;
}

function MerchBuyListContent() {
  const accountContext = useAccount();
  const { groupId = "", concertId = "" } = useParams();
  const api = useCatalogApi();
  const queryClient = useQueryClient();
  const session = useSession();
  const action = useAction();
  const currentUserId = accountContext?.account?.kind === "registered" ? accountContext.account.user.userId : null;

  const listQuery = useQuery({
    enabled: api !== null && session !== null && groupId !== "" && concertId !== "",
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
  });
  const purchasesQuery = useQuery({
    enabled: api !== null && session !== null && groupId !== "" && concertId !== "",
    queryKey: appQueryKeys.merchMyPurchases(session, groupId, concertId),
    retry: false,
    queryFn: async () => {
      if (api === null) throw new RegistrationError(0, "unauthenticated");
      try {
        return await api.myMerchPurchases(groupId, concertId);
      } catch (error) {
        if (error instanceof RegistrationError && error.code === "not_found") return null;
        throw error;
      }
    },
  });

  async function reloadMerchQueries() {
    if (session === null) return;
    await Promise.all(
      merchInvalidationKeys(session, groupId, concertId).map((queryKey) => queryClient.invalidateQueries({ queryKey })),
    );
  }

  function pressPurchaseStatus(item: MerchPurchaseItem, value: MerchPurchaseStatus) {
    if (action.pending || api === null) return;
    const purchaseStatus = item.purchaseStatus === value ? null : value;
    void action.run(async () => {
      try {
        const result = await api.putMerchPurchaseStatus(groupId, concertId, item.id, { purchaseStatus });
        queryClient.setQueryData<MerchPurchaseList>(
          appQueryKeys.merchMyPurchases(session, groupId, concertId),
          (current) => current === undefined ? current : purchaseListWithStatus(current, result.itemId, result.purchaseStatus),
        );
      } catch (error) {
        if (error instanceof RegistrationError && (error.code === "not_found" || error.code === "forbidden")) await reloadMerchQueries();
        throw error;
      }
      await reloadMerchQueries();
    }, undefined, purchaseStatusErrorMessage);
  }

  function retryLoad() {
    if (listQuery.error !== null) void listQuery.refetch();
    if (purchasesQuery.error !== null) void purchasesQuery.refetch();
  }

  const missing = listQuery.data === null || purchasesQuery.data === null;
  const loadError = missing ? null : listQuery.error ?? purchasesQuery.error;
  const loadErrorMessage = missing
    ? "公演が見つかりません。すでに削除されている可能性があります。"
    : registrationMessage(loadError);
  const loadFailure = loadError === null ? null : (
    <div className="grid justify-items-start gap-3">
      <Notice message={loadErrorMessage} />
      <Button
        disabled={listQuery.isRefetching || purchasesQuery.isRefetching}
        onClick={retryLoad}
        size="sm"
        variant="secondary"
      >
        もう一度読み込む
      </Button>
    </div>
  );

  let content: ReactNode;
  if (api === null || listQuery.isPending || purchasesQuery.isPending) {
    content = <p className="text-[15px] text-muted-foreground">読み込んでいます。</p>;
  } else if (listQuery.data === null || purchasesQuery.data === null) {
    content = <Notice message="公演が見つかりません。すでに削除されている可能性があります。" />;
  } else if (listQuery.data === undefined || purchasesQuery.data === undefined) {
    content = loadFailure ?? <p className="text-[15px] text-muted-foreground">読み込んでいます。</p>;
  } else if (purchasesQuery.data.items.length === 0) {
    content = <>{loadFailure}<EmptyBuyList /></>;
  } else {
    const purchases = purchasesQuery.data;
    const imagesPaused = listQuery.data.imagesPaused;
    content = (
      <>
        {loadFailure}
        <section aria-label="合計" className="relative overflow-hidden rounded-2xl bg-status-info-soft px-5 py-5">
          <TotalArtwork />
          <div className="relative">
            <p className="text-[13px] leading-5">売り切れを除いた合計</p>
            <p className="mt-1 font-latin text-[32px] font-extrabold leading-10">{formatMerchAmount(purchases.totalExcludingSoldOut)}</p>
            <p className="mt-2 flex items-baseline gap-4 text-[13px] leading-5">
              <span>全品の合計</span>
              <span className="font-latin font-bold">{formatMerchAmount(purchases.total)}</span>
            </p>
            {purchases.unpricedCount > 0 ? (
              <p className="mt-2 text-[12px] leading-5 text-muted-foreground">価格なしの{purchases.unpricedCount}件は合計に入っていません</p>
            ) : null}
          </div>
        </section>
        <section aria-labelledby="buy-list-heading" className="space-y-3">
          <h2 id="buy-list-heading" className="text-[15px] font-bold">自分が買う物</h2>
          <div className="overflow-hidden rounded-2xl bg-card">
            {purchases.items.map((item) => (
              <article key={item.id} className="flex items-start gap-3 border-b border-border px-4 py-4 last:border-b-0">
                <ItemImage imagePaused={imagesPaused} item={item} />
                <div className="min-w-0 flex-1">
                  <h3 className="text-[15px] font-bold leading-6 wrap-anywhere">{item.name}</h3>
                  <p className="mt-1 text-[12px] leading-5 wrap-anywhere text-muted-foreground">{requesterLabel(item, currentUserId)}</p>
                  <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
                    <p className="flex items-baseline gap-2 font-latin font-bold">
                      <span className="text-xl whitespace-nowrap">{formatMerchItemQuantity(item.totalQuantity)}</span>
                      <span className="text-[15px]">{formatMerchAmount(item.amount)}</span>
                    </p>
                    <PurchaseStatusButtons item={item} pending={action.pending} onPress={pressPurchaseStatus} />
                  </div>
                </div>
              </article>
            ))}
          </div>
        </section>
      </>
    );
  }

  return (
    <RegistrationScreen group back title="買う物">
      <Notice message={action.message} />
      {content}
    </RegistrationScreen>
  );
}
