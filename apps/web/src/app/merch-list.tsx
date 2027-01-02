import { useQueryClient } from "@tanstack/react-query";
import { useCallback, useEffect, useRef, useState } from "react";
import type { Dispatch, FormEvent, RefObject, SetStateAction } from "react";
import { Link, useParams } from "react-router";
import { ImageCropper } from "../components/merch/image-cropper";
import type { ImageCropResult } from "../components/merch/image-cropper";
import { BackButton } from "../components/ui/back-button";
import { Button } from "../components/ui/button";
import { InlineConfirm } from "../components/ui/inline-confirm";
import { SegmentedControl } from "../components/ui/segmented-control";
import { StatusBadge } from "../components/ui/status-badge";
import { appQueryKeys, merchInvalidationKeys } from "./app-cache";
import { useCatalogApi } from "./concert-screen-utils";
import type {
  MerchDeletionImpact,
  MerchDraft,
  MerchItemPatchInput,
  MerchList,
  MerchListItem,
} from "./merch-api";
import { useSession } from "./session-provider";
import {
  createMerchPreviewUrl,
  formatMerchAmount,
  formatMerchQuantity,
  formatMerchTotalQuantity,
  merchDraftMatchesConcert,
  merchImageLimitError,
  merchImagesPausedMessage,
  merchItemInitial,
  parseMerchPrice,
} from "./merch-utils";
import {
  ActionProgress,
  LoadError, Notice,
  RegistrationScreen,
  detailClass,
  fieldClass,
  registrationMessage,
} from "./registration-screen";
import { RegistrationError } from "./registration";
import type { ConcertDetail, Member } from "./registration";
import { useModalDialog } from "./use-modal-dialog";

type MerchListData = {
  concert: ConcertDetail;
  list: MerchList;
  drafts: MerchDraft[];
  members: Member[];
};
type Scope = "tour" | "concert";
type PendingAction = "request" | "buyer" | "item" | "delete" | "draft";
type ItemFormState = {
  itemId: string;
  baseName: string;
  basePrice: number | null;
  name: string;
  priceInput: string;
};
type MerchItemSaveInput = {
  name: string;
  price: number | null;
  crop: ImageCropResult | null;
  baseName: string;
  basePrice: number | null;
};

const quantityMin = 1;
const quantityMax = 99;
const quantityErrorMessage = "欲しい数は1〜99で入力してください。";
const photoLimitMessage = "今は写真を追加できません。";

function encodedMerchPath(groupId: string, concertId: string) {
  return `/groups/${encodeURIComponent(groupId)}/concerts/${encodeURIComponent(concertId)}/merch`;
}

function encodedConcertPath(groupId: string, concertId: string) {
  return `/groups/${encodeURIComponent(groupId)}/concerts/${encodeURIComponent(concertId)}`;
}

function screenErrorMessage(error: unknown) {
  if (error instanceof RegistrationError && error.code === "not_found") {
    return "品目か公演が見つかりません。すでに削除されている可能性があります。";
  }
  return registrationMessage(error);
}

function priceInputValue(price: number | null) {
  return price?.toString() ?? "";
}

function syncedItemForm(current: ItemFormState, item: MerchListItem): ItemFormState {
  const nextName = current.baseName !== item.name && current.name.trim() === current.baseName ? item.name : current.name;
  const parsedPrice = parseMerchPrice(current.priceInput);
  const priceUntouched = parsedPrice.error === null && parsedPrice.price === current.basePrice;
  const nextPriceInput = current.basePrice !== item.price && priceUntouched ? priceInputValue(item.price) : current.priceInput;
  if (
    current.baseName === item.name &&
    current.basePrice === item.price &&
    current.name === nextName &&
    current.priceInput === nextPriceInput
  ) return current;
  return {
    ...current,
    baseName: item.name,
    basePrice: item.price,
    name: nextName,
    priceInput: nextPriceInput,
  };
}

function parseQuantityInput(value: string) {
  if (!/^\d+$/u.test(value.trim())) return null;
  const quantity = Number(value);
  if (!Number.isInteger(quantity) || quantity < quantityMin || quantity > quantityMax) return null;
  return quantity;
}

function clampQuantity(quantity: number) {
  return Math.min(quantityMax, Math.max(quantityMin, quantity));
}

function deletionImpactText(impact: MerchDeletionImpact) {
  const requests = new Map<string, { displayName: string; quantity: number }>();
  const buyerNames: string[] = [];
  const seenBuyerNames = new Set<string>();
  for (const entry of impact.impacts) {
    for (const request of entry.requests) {
      const current = requests.get(request.userId);
      requests.set(request.userId, {
        displayName: request.displayName,
        quantity: (current?.quantity ?? 0) + request.quantity,
      });
    }
    if (entry.buyer !== null && !seenBuyerNames.has(entry.buyer.displayName)) {
      seenBuyerNames.add(entry.buyer.displayName);
      buyerNames.push(entry.buyer.displayName);
    }
  }
  const requestText = [...requests.values()]
    .map((request) => `${request.displayName}さん（${formatMerchQuantity(request.quantity)}）`)
    .join("、");
  const parts: string[] = [];
  if (requestText !== "") parts.push(`${requestText}の欲しい数`);
  if (buyerNames.length > 0) parts.push(`購入担当（${buyerNames.map((name) => `${name}さん`).join("、")}）の記録`);
  if (parts.length === 0) return null;
  return `${parts.join("と、")}が消えます。`;
}

function PhotoIcon({ className = "size-5" }: { className?: string }) {
  return <svg aria-hidden="true" viewBox="0 0 24 24" className={className} fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round"><rect x="3" y="4" width="18" height="16" rx="2" /><circle cx="9" cy="9" r="1.5" /><path d="m5 18 5-5 3 3 3-3 3 3" /></svg>;
}

function BagIcon() {
  return <svg aria-hidden="true" viewBox="0 0 24 24" className="size-5" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="M6 8h12l1 12H5L6 8Z" /><path d="M9 10V7a3 3 0 0 1 6 0v3" /></svg>;
}

function PeopleIcon() {
  return <svg aria-hidden="true" viewBox="0 0 24 24" className="size-5" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><circle cx="9" cy="8" r="3" /><path d="M3.5 19a5.5 5.5 0 0 1 11 0" /><circle cx="17" cy="9" r="2.4" /><path d="M14.5 19a4.5 4.5 0 0 1 7 0" /></svg>;
}

function MerchListHeader({ groupId, concertId }: { groupId: string; concertId: string }) {
  return (
    <div className="flex items-center gap-4">
      <BackButton asChild>
        <Link to={encodedConcertPath(groupId, concertId)}><span aria-hidden="true" className="-mt-0.5 text-[26px] leading-none">‹</span></Link>
      </BackButton>
      <h1 tabIndex={-1} className="min-w-0 flex-1 text-lg font-bold focus-visible:outline-none">グッズ</h1>
      <Button asChild size="sm" className="shrink-0 px-4">
        <Link to={`${encodedConcertPath(groupId, concertId)}/merch-drafts/new`}><span aria-hidden="true">＋</span>品目を追加</Link>
      </Button>
    </div>
  );
}

function MerchThumbnail({ name, imageUrl, imagesPaused, large = false }: {
  name: string;
  imageUrl: string | null;
  imagesPaused: boolean;
  large?: boolean;
}) {
  const sizeClass = large ? "size-20 rounded-[22px] text-2xl" : "size-14 rounded-[10px] text-xl";
  if (imageUrl !== null && !imagesPaused) {
    return <img src={imageUrl} alt="" className={`${sizeClass} shrink-0 bg-secondary object-cover`} />;
  }
  if (imageUrl !== null && imagesPaused) {
    return <div className={`${sizeClass} grid shrink-0 place-items-center bg-secondary text-muted-foreground`}><PhotoIcon /></div>;
  }
  return (
    <div aria-hidden="true" className={`${sizeClass} grid shrink-0 place-items-center bg-secondary font-bold text-accent-ink`}>
      {merchItemInitial(name)}
    </div>
  );
}

function MerchEntries({ groupId, concertId }: { groupId: string; concertId: string }) {
  const base = encodedMerchPath(groupId, concertId);
  return (
    <section aria-labelledby="merch-entry-heading" className="space-y-3">
      <h2 id="merch-entry-heading" className="text-[15px] font-bold">買い物の確認</h2>
      <nav aria-label="買い物の確認" className="grid grid-cols-2 gap-3">
        <Link to={`${base}/buy`} className="flex min-h-14 items-center gap-2 rounded-2xl bg-card px-3 text-[15px] font-bold whitespace-nowrap focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring">
          <span className="grid size-6 shrink-0 place-items-center text-accent-ink"><BagIcon /></span>
          買う物
          <span aria-hidden="true" className="ml-auto text-xl leading-none text-muted-foreground">›</span>
        </Link>
        <Link to={`${base}/requested`} className="flex min-h-14 items-center gap-2 rounded-2xl bg-card px-3 text-[15px] font-bold whitespace-nowrap focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring">
          <span className="grid size-6 shrink-0 place-items-center text-accent-ink"><PeopleIcon /></span>
          頼んだ物
          <span aria-hidden="true" className="ml-auto text-xl leading-none text-muted-foreground">›</span>
        </Link>
      </nav>
    </section>
  );
}

function MerchItemRow({ item, imagesPaused, onOpen }: {
  item: MerchListItem;
  imagesPaused: boolean;
  onOpen: () => void;
}) {
  return (
    <li className="border-b border-border last:border-b-0">
      <button type="button" onClick={onOpen} className="flex min-h-20 w-full items-center gap-3 px-4 py-3 text-left focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring">
        <MerchThumbnail name={item.name} imageUrl={item.imageUrl} imagesPaused={imagesPaused} />
        <span className="min-w-0 flex-1">
          <span className="line-clamp-2 text-[15px] font-bold wrap-anywhere">{item.name}</span>
          <span className="mt-1 block text-[13px] text-muted-foreground">
            {formatMerchAmount(item.price)}{item.totalQuantity > 0 && `・${formatMerchTotalQuantity(item.totalQuantity)}`}
          </span>
          <span className="mt-1.5 flex min-w-0 flex-wrap items-center gap-2">
            {item.buyer === null
              ? <StatusBadge tone="accent">担当未定</StatusBadge>
              : <span className="min-w-0 text-[13px] font-bold wrap-anywhere">担当 {item.buyer.displayName}</span>}
            {item.purchaseStatus === "bought" && <StatusBadge tone="success">買えた</StatusBadge>}
            {item.purchaseStatus === "sold_out" && <StatusBadge tone="danger">売り切れ</StatusBadge>}
          </span>
        </span>
        <span aria-hidden="true" className="shrink-0 text-xl leading-none text-muted-foreground">›</span>
      </button>
    </li>
  );
}

function QuantityStepper({ quantityInput, error, pending, onChange, onSave, onDelete, canDelete }: {
  quantityInput: string;
  error: string | null;
  pending: boolean;
  canDelete: boolean;
  onChange: (value: string) => void;
  onSave: () => void;
  onDelete: () => void;
}) {
  const quantity = parseQuantityInput(quantityInput);
  function step(delta: number) {
    const base = quantity ?? quantityMin;
    onChange(String(clampQuantity(base + delta)));
  }
  return (
    <section aria-labelledby="merch-quantity-heading" className="space-y-3">
      <h3 id="merch-quantity-heading" className="text-[15px] font-bold">欲しい数</h3>
      <div className="grid grid-cols-[44px_minmax(0,1fr)_44px] gap-2">
        <button type="button" aria-label="欲しい数を減らす" disabled={pending || (quantity ?? quantityMin) <= quantityMin} onClick={() => step(-1)} className="grid size-11 place-items-center rounded-full bg-secondary text-xl font-bold focus-visible:outline-2 focus-visible:outline-ring disabled:opacity-40">−</button>
        <label className="sr-only" htmlFor="merch-quantity-input">自分の欲しい数</label>
        <input
          id="merch-quantity-input"
          type="number"
          min={quantityMin}
          max={quantityMax}
          inputMode="numeric"
          aria-invalid={error !== null}
          aria-describedby={error === null ? undefined : "merch-quantity-error"}
          value={quantityInput}
          disabled={pending}
          onChange={(event) => onChange(event.currentTarget.value)}
          className="min-h-11 w-full rounded-xl border border-input bg-secondary px-3 text-center text-lg font-bold focus-visible:outline-2 focus-visible:outline-ring aria-invalid:border-destructive"
        />
        <button type="button" aria-label="欲しい数を増やす" disabled={pending || (quantity ?? quantityMax) >= quantityMax} onClick={() => step(1)} className="grid size-11 place-items-center rounded-full bg-secondary text-xl font-bold focus-visible:outline-2 focus-visible:outline-ring disabled:opacity-40">＋</button>
      </div>
      {error !== null && <p id="merch-quantity-error" role="alert" className="rounded-xl bg-danger-soft px-3 py-2 text-[13px] text-destructive">{error}</p>}
      <Button type="button" className="w-full" disabled={pending} onClick={onSave}>数を保存</Button>
      <div className="text-center">
        <button type="button" disabled={pending || !canDelete} onClick={onDelete} className="min-h-11 rounded-full px-2 text-[13px] font-bold text-muted-foreground focus-visible:outline-2 focus-visible:outline-ring disabled:opacity-50">欲しい数を削除</button>
      </div>
    </section>
  );
}

function BuyerPicker({ item, members, pending, onAssign, onClear }: {
  item: MerchListItem;
  members: Member[];
  pending: boolean;
  onAssign: (userId: string) => void;
  onClear: () => void;
}) {
  return (
    <section aria-labelledby="merch-buyer-heading" className="space-y-3">
      <div className="flex items-center justify-between gap-3">
        <h3 id="merch-buyer-heading" className="text-[15px] font-bold">購入担当</h3>
        {item.purchaseStatus !== null && (
          <StatusBadge tone={item.purchaseStatus === "bought" ? "success" : "danger"}>
            {item.purchaseStatus === "bought" ? "買えた" : "売り切れ"}
          </StatusBadge>
        )}
      </div>
      <div role="radiogroup" aria-label="購入担当" className="grid gap-2">
        {members.map((member) => {
          const selected = item.buyer?.userId === member.userId;
          return (
            <button
              key={member.userId}
              type="button"
              role="radio"
              aria-checked={selected}
              disabled={pending || selected}
              onClick={() => onAssign(member.userId)}
              className="flex min-h-11 items-center justify-between rounded-xl bg-secondary px-3 text-left font-bold focus-visible:outline-2 focus-visible:outline-ring disabled:opacity-60"
            >
              <span>{member.displayName}</span>
              {selected && <StatusBadge tone="info">担当</StatusBadge>}
            </button>
          );
        })}
      </div>
      {item.buyer !== null && (
        <Button type="button" variant="outline" className="w-full" disabled={pending} onClick={onClear}>担当を外す</Button>
      )}
    </section>
  );
}

function DeleteConfirmation({ text, pending, onCancel, onConfirm }: {
  text: string;
  pending: boolean;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  return (
    <div role="alertdialog" aria-labelledby="merch-delete-title" aria-describedby="merch-delete-description" className="space-y-4 py-2">
      <div>
        <h3 id="merch-delete-title" className="text-lg font-bold">この品目を削除しますか。</h3>
        <p id="merch-delete-description" className="mt-2 text-[15px] leading-6 text-muted-foreground">{text}</p>
      </div>
      <div className="grid grid-cols-2 gap-3">
        <Button type="button" variant="outline" disabled={pending} onClick={onCancel}>やめる</Button>
        <Button type="button" className="bg-destructive text-background hover:brightness-105" disabled={pending} onClick={onConfirm}>{pending ? <ActionProgress>削除しています</ActionProgress> : "削除する"}</Button>
      </div>
    </div>
  );
}

function useMerchCropPreview() {
  const cropRef = useRef<ImageCropResult | null>(null);
  const cropPreviewUrlRef = useRef<string | null>(null);
  const [crop, setCrop] = useState<ImageCropResult | null>(null);
  const [cropPreviewUrl, setCropPreviewUrl] = useState<string | null>(null);

  useEffect(() => () => {
    if (cropPreviewUrlRef.current !== null && typeof URL.revokeObjectURL === "function") {
      URL.revokeObjectURL(cropPreviewUrlRef.current);
    }
  }, []);

  function replaceCrop(next: ImageCropResult | null) {
    if (cropPreviewUrlRef.current !== null && typeof URL.revokeObjectURL === "function") {
      URL.revokeObjectURL(cropPreviewUrlRef.current);
      cropPreviewUrlRef.current = null;
    }
    const nextUrl = next === null ? null : createMerchPreviewUrl(next.blob);
    cropPreviewUrlRef.current = nextUrl;
    cropRef.current = next;
    setCropPreviewUrl(nextUrl);
    setCrop(next);
  }

  return { crop, cropPreviewUrl, cropRef, replaceCrop };
}

function MerchItemEditForm({
  item,
  itemForm,
  setItemForm,
  nameError,
  setNameError,
  priceError,
  setPriceError,
  photoError,
  setPhotoError,
  crop,
  cropPreviewUrl,
  cropRef,
  replaceCrop,
  imagesPaused,
  pending,
  pendingAction,
  initializedItemRef,
  runAction,
  onSaveItem,
}: {
  item: MerchListItem;
  itemForm: ItemFormState | null;
  setItemForm: Dispatch<SetStateAction<ItemFormState | null>>;
  nameError: string | null;
  setNameError: Dispatch<SetStateAction<string | null>>;
  priceError: string | null;
  setPriceError: Dispatch<SetStateAction<string | null>>;
  photoError: string | null;
  setPhotoError: Dispatch<SetStateAction<string | null>>;
  crop: ImageCropResult | null;
  cropPreviewUrl: string | null;
  cropRef: RefObject<ImageCropResult | null>;
  replaceCrop: (next: ImageCropResult | null) => void;
  imagesPaused: boolean;
  pending: boolean;
  pendingAction: PendingAction | null;
  initializedItemRef: RefObject<string | null>;
  runAction: <T>(name: PendingAction, task: () => Promise<T>) => Promise<T | null>;
  onSaveItem: (item: MerchListItem, input: MerchItemSaveInput) => Promise<"saved" | "image_limit">;
}) {
  const storedForm = itemForm?.itemId === item.id ? itemForm : null;
  const currentForm = storedForm === null ? null : syncedItemForm(storedForm, item);
  const formName = currentForm?.name ?? "";
  const formPriceInput = currentForm?.priceInput ?? "";
  const parsedPrice = parseMerchPrice(formPriceInput);
  const itemDirty = parsedPrice.error !== null ||
    formName.trim() !== (currentForm?.baseName ?? item.name) ||
    parsedPrice.price !== (currentForm?.basePrice ?? item.price) ||
    crop !== null;
  const canSaveItem = currentForm !== null && itemDirty;
  const shownImageUrl = cropPreviewUrl ?? (imagesPaused ? null : item.imageUrl);

  function updateItemForm(patch: Partial<Pick<ItemFormState, "name" | "priceInput">>) {
    setItemForm((current) => {
      if (current === null || current.itemId !== item.id) return current;
      return { ...syncedItemForm(current, item), ...patch };
    });
  }

  function submitItem(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (currentForm === null) return;
    const nextName = formName.trim();
    if (nextName === "") {
      setNameError("品名を入力してください。");
      return;
    }
    if ([...nextName].length > 200) {
      setNameError("品名は200字までです。");
      return;
    }
    if (parsedPrice.error !== null) {
      setPriceError(parsedPrice.error);
      return;
    }
    const submittedCrop = crop;
    const submittedItemId = item.id;
    void runAction("item", () => onSaveItem(item, {
      name: nextName,
      price: parsedPrice.price,
      crop: submittedCrop,
      baseName: currentForm.baseName,
      basePrice: currentForm.basePrice,
    })).then((result) => {
      if (initializedItemRef.current !== submittedItemId) return;
      if (result === "image_limit") {
        if (cropRef.current === submittedCrop) replaceCrop(null);
        setPhotoError(photoLimitMessage);
        return;
      }
      if (result === "saved") {
        if (cropRef.current === submittedCrop) replaceCrop(null);
        setPhotoError(null);
      }
    });
  }

  return (
    <form id="merch-item-edit-form" onSubmit={submitItem} className="space-y-4">
      <label className="block text-[13px] font-bold">
        品名
        <input
          value={formName}
          aria-invalid={nameError !== null}
          aria-describedby={nameError === null ? undefined : "merch-item-name-error"}
          onChange={(event) => {
            updateItemForm({ name: event.currentTarget.value });
            setNameError(null);
          }}
          className={fieldClass}
        />
      </label>
      {nameError !== null && <p id="merch-item-name-error" role="alert" className="rounded-xl bg-danger-soft px-3 py-2 text-[13px] text-destructive">{nameError}</p>}
      <label className="block text-[13px] font-bold">
        価格（円）
        <input
          value={formPriceInput}
          inputMode="numeric"
          aria-invalid={priceError !== null}
          aria-describedby={priceError === null ? undefined : "merch-item-price-error"}
          onChange={(event) => {
            updateItemForm({ priceInput: event.currentTarget.value });
            setPriceError(null);
          }}
          className={fieldClass}
        />
      </label>
      {priceError !== null && <p id="merch-item-price-error" role="alert" className="rounded-xl bg-danger-soft px-3 py-2 text-[13px] text-destructive">{priceError}</p>}
      <div className="space-y-2">
        <p className="text-[13px] font-bold">写真</p>
        {shownImageUrl !== null && <img src={shownImageUrl} alt="品目の写真" className="max-h-44 w-full rounded-2xl bg-secondary object-contain" />}
        <ImageCropper onCrop={(result) => {
          setPhotoError(null);
          replaceCrop(result);
        }} />
        {photoError !== null && <p role="alert" className="rounded-xl bg-danger-soft px-3 py-2 text-[13px] text-destructive">{photoError}</p>}
      </div>
      <Button type="submit" className="w-full" disabled={pending || !canSaveItem}>
        {pending && pendingAction === "item" ? <ActionProgress>保存しています</ActionProgress> : "保存"}
      </Button>
    </form>
  );
}

function MerchItemSheet({ open, item, members, imagesPaused, pending, pendingAction, actionMessage, onClose, runAction, onSaveRequest, onDeleteRequest, onAssignBuyer, onClearBuyer, onSaveItem, onDeleteStart, onDeleteConfirm }: {
  open: boolean;
  item: MerchListItem | null;
  members: Member[];
  imagesPaused: boolean;
  pending: boolean;
  pendingAction: PendingAction | null;
  actionMessage: string | null;
  onClose: () => void;
  runAction: <T>(name: PendingAction, task: () => Promise<T>) => Promise<T | null>;
  onSaveRequest: (item: MerchListItem, quantity: number) => Promise<void>;
  onDeleteRequest: (item: MerchListItem) => Promise<void>;
  onAssignBuyer: (item: MerchListItem, userId: string) => Promise<void>;
  onClearBuyer: (item: MerchListItem) => Promise<void>;
  onSaveItem: (item: MerchListItem, input: MerchItemSaveInput) => Promise<"saved" | "image_limit">;
  onDeleteStart: (item: MerchListItem) => Promise<string | null>;
  onDeleteConfirm: (item: MerchListItem) => Promise<void>;
}) {
  const closeButtonRef = useRef<HTMLButtonElement | null>(null);
  const editTitleRef = useRef<HTMLHeadingElement | null>(null);
  const editButtonRef = useRef<HTMLButtonElement | null>(null);
  const dialogRef = useModalDialog(open, closeButtonRef);
  const initializedItemRef = useRef<string | null>(null);
  const { crop, cropPreviewUrl, cropRef, replaceCrop } = useMerchCropPreview();
  const [quantityInput, setQuantityInput] = useState("1");
  const [quantityError, setQuantityError] = useState<string | null>(null);
  const [itemForm, setItemForm] = useState<ItemFormState | null>(null);
  const [nameError, setNameError] = useState<string | null>(null);
  const [priceError, setPriceError] = useState<string | null>(null);
  const [photoError, setPhotoError] = useState<string | null>(null);
  const [deleteText, setDeleteText] = useState<{ itemId: string; text: string } | null>(null);
  const [editingItemId, setEditingItemId] = useState<string | null>(null);
  const wasEditingRef = useRef(false);
  const itemId = item?.id ?? null;
  const myQuantity = item?.myQuantity ?? 0;
  const editing = open && item !== null && editingItemId === item.id;

  useEffect(() => {
    if (!open || item === null) {
      initializedItemRef.current = null;
      return;
    }
    if (initializedItemRef.current !== item.id) {
      initializedItemRef.current = item.id;
      setItemForm({
        itemId: item.id,
        baseName: item.name,
        basePrice: item.price,
        name: item.name,
        priceInput: priceInputValue(item.price),
      });
      setNameError(null);
      setPriceError(null);
      setPhotoError(null);
      setDeleteText(null);
      replaceCrop(null);
      return;
    }
    setItemForm((current) => {
      if (current === null || current.itemId !== item.id) return current;
      return syncedItemForm(current, item);
    });
  }, [open, item]);

  // effectで戻すと、前の品目の数が出たままシートが開き、そのあいだの入力に数字が混ざる。
  const quantitySource = open && itemId !== null ? `${itemId}:${myQuantity}` : null;
  const [shownQuantitySource, setShownQuantitySource] = useState<string | null>(null);
  if (shownQuantitySource !== quantitySource) {
    setShownQuantitySource(quantitySource);
    if (quantitySource !== null) {
      setQuantityInput(String(Math.max(quantityMin, myQuantity)));
      setQuantityError(null);
    }
  }

  useEffect(() => {
    if (!open) {
      wasEditingRef.current = false;
      setEditingItemId(null);
      return;
    }
    if (editing && !wasEditingRef.current) editTitleRef.current?.focus();
    if (!editing && wasEditingRef.current) editButtonRef.current?.focus();
    wasEditingRef.current = editing;
  }, [editing, open]);

  if (item === null) return <dialog ref={dialogRef} aria-label="品目の詳細" className="hidden" />;
  const currentItem = item;
  const activeDeleteText = deleteText?.itemId === item.id ? deleteText.text : null;

  function saveQuantity() {
    const quantity = parseQuantityInput(quantityInput);
    if (quantity === null) {
      setQuantityError(quantityErrorMessage);
      return;
    }
    setQuantityError(null);
    void runAction("request", () => onSaveRequest(currentItem, quantity));
  }

  function startDelete() {
    void runAction("delete", async () => {
      const text = await onDeleteStart(currentItem);
      if (text !== null) setDeleteText({ itemId: currentItem.id, text });
    });
  }

  function confirmDelete() {
    void runAction("delete", () => onDeleteConfirm(currentItem));
  }

  function closeSheet() {
    setEditingItemId(null);
    onClose();
  }

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby="merch-item-sheet-title"
      className="fixed inset-x-0 bottom-0 top-auto mx-auto max-h-[88dvh] w-full max-w-lg overflow-y-auto overscroll-contain rounded-t-[28px] border-0 bg-card p-4 pb-[max(1rem,env(safe-area-inset-bottom))] text-foreground shadow-[0_-8px_32px_rgb(0_0_0/0.5)] backdrop:bg-black/60"
      onCancel={(event) => {
        event.preventDefault();
        closeSheet();
      }}
    >
      <div hidden={activeDeleteText !== null} className="space-y-6">
        <div className="flex items-start gap-3">
          {!editing && (
            <MerchThumbnail name={item.name} imageUrl={cropPreviewUrl ?? item.imageUrl} imagesPaused={imagesPaused && cropPreviewUrl === null} large />
          )}
          <div className="min-w-0 flex-1 pt-1">
            <h2 id="merch-item-sheet-title" ref={editTitleRef} tabIndex={-1} className="text-lg font-bold wrap-anywhere">{editing ? "品目を編集" : item.name}</h2>
            {!editing && (
              <>
                <p className="mt-1 text-[13px] text-muted-foreground">{formatMerchAmount(item.price)}</p>
                <p className="mt-1 text-[12px] text-muted-foreground">{formatMerchTotalQuantity(item.totalQuantity)}</p>
              </>
            )}
          </div>
          <button ref={closeButtonRef} type="button" aria-label="閉じる" onClick={closeSheet} className="grid size-11 shrink-0 place-items-center rounded-full bg-secondary text-2xl leading-none focus-visible:outline-2 focus-visible:outline-ring">
            <span aria-hidden="true">×</span>
          </button>
        </div>
        <Notice message={actionMessage} />
        {open && (
          <>
            <div hidden={editing} className="space-y-6">
              <QuantityStepper
                quantityInput={quantityInput}
                error={quantityError}
                pending={pending}
                canDelete={item.myQuantity > 0}
                onChange={(value) => {
                  setQuantityInput(value);
                  setQuantityError(null);
                }}
                onSave={saveQuantity}
                onDelete={() => void runAction("request", () => onDeleteRequest(item))}
              />
              <BuyerPicker
                item={item}
                members={members}
                pending={pending}
                onAssign={(userId) => void runAction("buyer", () => onAssignBuyer(item, userId))}
                onClear={() => void runAction("buyer", () => onClearBuyer(item))}
              />
              <Button ref={editButtonRef} type="button" variant="outline" className="w-full" onClick={() => setEditingItemId(item.id)} aria-controls="merch-item-edit-form">品目を編集</Button>
            </div>
            <div hidden={!editing} className="space-y-6">
              <MerchItemEditForm
                item={item}
                itemForm={itemForm}
                setItemForm={setItemForm}
                nameError={nameError}
                setNameError={setNameError}
                priceError={priceError}
                setPriceError={setPriceError}
                photoError={photoError}
                setPhotoError={setPhotoError}
                crop={crop}
                cropPreviewUrl={cropPreviewUrl}
                cropRef={cropRef}
                replaceCrop={replaceCrop}
                imagesPaused={imagesPaused}
                pending={pending}
                pendingAction={pendingAction}
                initializedItemRef={initializedItemRef}
                runAction={runAction}
                onSaveItem={onSaveItem}
              />
              <div className="border-t border-border pt-4 text-center">
                <button type="button" disabled={pending} onClick={startDelete} className="min-h-11 rounded-full px-2 text-[13px] font-bold text-destructive focus-visible:outline-2 focus-visible:outline-ring disabled:opacity-50">
                  品目を削除
                </button>
              </div>
              <Button type="button" variant="outline" className="w-full" disabled={pending && pendingAction === "item"} onClick={() => setEditingItemId(null)}>数と担当へ戻る</Button>
            </div>
          </>
        )}
      </div>
      {activeDeleteText !== null && (
        <DeleteConfirmation
          text={activeDeleteText}
          pending={pending}
          onCancel={() => setDeleteText(null)}
          onConfirm={confirmDelete}
        />
      )}
    </dialog>
  );
}

export function MerchList() {
  const [confirmingDraftId, setConfirmingDraftId] = useState<string | null>(null);
  const { groupId = "", concertId = "" } = useParams();
  const api = useCatalogApi();
  const queryClient = useQueryClient();
  const session = useSession();
  const loadRevisionRef = useRef(0);
  const pendingRef = useRef(false);
  const cropUploadRef = useRef<{ itemId: string; crop: ImageCropResult; uploadKey: string } | null>(null);
  const [data, setData] = useState<MerchListData | null>(null);
  const [loading, setLoading] = useState(true);
  const [missing, setMissing] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [scope, setScope] = useState<Scope>("tour");
  const [selectedItemId, setSelectedItemId] = useState<string | null>(null);
  const [pendingAction, setPendingAction] = useState<PendingAction | null>(null);
  const [actionMessage, setActionMessage] = useState<string | null>(null);
  const lastSelectedItemRef = useRef<MerchListItem | null>(null);

  const loadData = useCallback(async (initial: boolean) => {
    if (api === null) return;
    const revision = ++loadRevisionRef.current;
    if (initial) {
      setLoading(true);
      setMissing(false);
      setLoadError(null);
    }
    try {
      const [concert, list, drafts, members] = await Promise.all([
        api.concert(groupId, concertId),
        api.merchList(groupId, concertId),
        api.merchDrafts(groupId),
        api.members(groupId),
      ]);
      if (revision !== loadRevisionRef.current) return;
      setData({
        concert,
        list,
        drafts: drafts.filter((draft) => merchDraftMatchesConcert(draft, concert)),
        members,
      });
      setMissing(false);
      setLoadError(null);
      setLoading(false);
    } catch (error) {
      if (revision !== loadRevisionRef.current) return;
      if (error instanceof RegistrationError && error.status === 404 && error.code === "not_found") {
        setMissing(true);
      } else {
        setLoadError(screenErrorMessage(error));
      }
      setLoading(false);
    }
  }, [api, groupId, concertId]);

  useEffect(() => {
    void loadData(true);
  }, [loadData]);

  function invalidateMerchData() {
    if (session === null) return;
    const keys = [...merchInvalidationKeys(session, groupId, concertId), appQueryKeys.merchDrafts(session, groupId)];
    for (const queryKey of keys) void queryClient.invalidateQueries({ queryKey });
  }

  async function refreshMerchData() {
    invalidateMerchData();
    await loadData(false);
  }

  async function runAction<T>(name: PendingAction, task: () => Promise<T>): Promise<T | null> {
    if (pendingRef.current) return null;
    pendingRef.current = true;
    setPendingAction(name);
    setActionMessage(null);
    try {
      return await task();
    } catch (error) {
      setActionMessage(screenErrorMessage(error));
      return null;
    } finally {
      pendingRef.current = false;
      setPendingAction(null);
    }
  }

  async function saveRequest(item: MerchListItem, quantity: number) {
    if (api === null) return;
    await api.putMerchRequest(groupId, concertId, item.id, { quantity });
    await refreshMerchData();
  }

  async function deleteRequest(item: MerchListItem) {
    if (api === null) return;
    await api.deleteMerchRequest(groupId, concertId, item.id);
    await refreshMerchData();
  }

  async function assignBuyer(item: MerchListItem, userId: string) {
    if (api === null) return;
    await api.putMerchBuyer(groupId, concertId, item.id, { userId });
    await refreshMerchData();
  }

  async function clearBuyer(item: MerchListItem) {
    if (api === null) return;
    await api.deleteMerchBuyer(groupId, concertId, item.id);
    await refreshMerchData();
  }

  async function uploadKeyForCrop(item: MerchListItem, crop: ImageCropResult) {
    if (api === null) throw new RegistrationError(0, "unauthenticated");
    const cached = cropUploadRef.current;
    if (cached !== null && cached.itemId === item.id && cached.crop === crop) return cached.uploadKey;
    const upload = await api.uploadMerchImage(groupId, crop.blob, "image/jpeg");
    cropUploadRef.current = { itemId: item.id, crop, uploadKey: upload.uploadKey };
    return upload.uploadKey;
  }

  async function saveItem(item: MerchListItem, input: MerchItemSaveInput): Promise<"saved" | "image_limit"> {
    if (api === null) throw new RegistrationError(0, "unauthenticated");
    const patch: MerchItemPatchInput = {};
    if (input.name !== input.baseName) patch.name = input.name;
    if (input.price !== input.basePrice) patch.price = input.price;
    try {
      if (input.crop !== null) patch.uploadKey = await uploadKeyForCrop(item, input.crop);
    } catch (error) {
      if (merchImageLimitError(error)) return "image_limit";
      throw error;
    }
    if (Object.keys(patch).length === 0) return "saved";
    try {
      await api.updateMerchItem(groupId, item.id, patch);
    } catch (error) {
      if (merchImageLimitError(error)) return "image_limit";
      throw error;
    }
    cropUploadRef.current = null;
    await refreshMerchData();
    return "saved";
  }

  async function deleteItemNow(item: MerchListItem) {
    if (api === null) return;
    await api.deleteMerchItem(groupId, item.id);
    setSelectedItemId(null);
    await refreshMerchData();
  }

  async function deleteItemStart(item: MerchListItem) {
    if (api === null) return null;
    const impact = await api.merchItemDeletionImpact(groupId, item.id);
    const text = deletionImpactText(impact);
    if (text === null) {
      await deleteItemNow(item);
      return null;
    }
    return text;
  }

  const effectiveScope: Scope = data?.concert.tour === null ? "concert" : scope;
  const items = data === null ? [] : (effectiveScope === "tour" ? data.list.tourItems : data.list.concertItems);
  const selectedItem = items.find((item) => item.id === selectedItemId) ?? null;
  if (selectedItem !== null) lastSelectedItemRef.current = selectedItem;

  function openDraftPath(draftId: string) {
    return `${encodedConcertPath(groupId, concertId)}/merch-drafts/${encodeURIComponent(draftId)}`;
  }

  if (missing) {
    return (
      <RegistrationScreen title="グッズ" group back>
        <Notice message="公演が見つかりません。すでに削除されている可能性があります。" />
        <Button asChild className="w-full"><Link to={`/groups/${encodeURIComponent(groupId)}/concerts`}>公演一覧へ戻る</Link></Button>
      </RegistrationScreen>
    );
  }

  return (
    <RegistrationScreen title="グッズ" group header={<MerchListHeader groupId={groupId} concertId={concertId} />}>
      {loading && <p className={detailClass}>読み込んでいます。</p>}
      <LoadError message={loadError} />
      {selectedItemId === null && <Notice message={actionMessage} />}
      {data !== null && (
        <>
          {data.concert.tour !== null && (
            <SegmentedControl
              className="rounded-2xl"
              label="グッズの範囲"
              options={[{ value: "tour", label: "ツアー" }, { value: "concert", label: "この公演" }]}
              value={effectiveScope}
              onValueChange={setScope}
            />
          )}
          <MerchEntries groupId={groupId} concertId={concertId} />
          {data.list.imagesPaused && (
            <p className="rounded-xl bg-secondary px-3 py-2 text-[13px] text-muted-foreground">{merchImagesPausedMessage()}</p>
          )}
          {data.drafts.length > 0 && (
            <section aria-labelledby="merch-drafts-heading" className="space-y-3">
              <h2 id="merch-drafts-heading" className="text-lg font-bold">下書き</h2>
              <ul className="grid gap-2">
                {data.drafts.map((draft) => (
                  <li key={draft.id} className="flex flex-wrap items-center gap-3 rounded-2xl bg-card p-3">
                    <MerchThumbnail name={draft.name} imageUrl={draft.imageUrl} imagesPaused={data.list.imagesPaused} />
                    <div className="min-w-0 flex-1">
                      <p className="line-clamp-2 text-[15px] font-bold wrap-anywhere">{draft.name}</p>
                      <p className="mt-1 text-[12px] text-muted-foreground">
                        {formatMerchAmount(draft.price)}・{draft.owner.kind === "tour" ? "ツアー" : "この公演"}
                      </p>
                    </div>
                    <Link to={openDraftPath(draft.id)} aria-label={`${draft.name}を開く`} className="flex min-h-11 items-center rounded-full px-2 text-[13px] font-bold text-accent-ink focus-visible:outline-2 focus-visible:outline-ring">
                      開く
                    </Link>
                    <button
                      type="button"
                      aria-label={`${draft.name}の下書きを削除`}
                      disabled={pendingAction !== null}
                      onClick={() => setConfirmingDraftId(draft.id)}
                      className="min-h-11 rounded-full px-2 text-[13px] font-bold text-destructive focus-visible:outline-2 focus-visible:outline-ring disabled:opacity-50"
                    >
                      削除
                    </button>
                    {confirmingDraftId === draft.id && (
                      <InlineConfirm
                        flat
                        message={`「${draft.name}」の下書きが消えます。元に戻せません。`}
                        confirmLabel="下書きを削除"
                        pending={pendingAction === "draft"}
                        pendingLabel={<ActionProgress>削除しています</ActionProgress>}
                        disabled={pendingAction !== null}
                        onCancel={() => setConfirmingDraftId(null)}
                        onConfirm={() => void runAction("draft", async () => {
                          if (api === null) return;
                          await api.deleteMerchDraft(groupId, draft.id);
                          await refreshMerchData();
                        })}
                      />
                    )}
                  </li>
                ))}
              </ul>
            </section>
          )}
          <section aria-labelledby="merch-items-heading" className="space-y-3">
            <h2 id="merch-items-heading" className="text-[15px] font-bold">{effectiveScope === "tour" ? "ツアーグッズ" : "公演限定グッズ"}</h2>
            {items.length === 0 ? (
              <p className={detailClass}>{effectiveScope === "tour" ? "ツアーグッズは、まだありません。" : "公演限定グッズは、まだありません。"}</p>
            ) : (
              <ul className="overflow-hidden rounded-2xl bg-card">
                {items.map((item) => (
                  <MerchItemRow
                    key={item.id}
                    item={item}
                    imagesPaused={data.list.imagesPaused}
                    onOpen={() => setSelectedItemId(item.id)}
                  />
                ))}
              </ul>
            )}
          </section>
        </>
      )}
      <MerchItemSheet
        open={selectedItem !== null}
        item={selectedItem ?? lastSelectedItemRef.current}
        members={data?.members ?? []}
        imagesPaused={data?.list.imagesPaused ?? false}
        pending={pendingAction !== null}
        pendingAction={pendingAction}
        actionMessage={actionMessage}
        onClose={() => setSelectedItemId(null)}
        runAction={runAction}
        onSaveRequest={saveRequest}
        onDeleteRequest={deleteRequest}
        onAssignBuyer={assignBuyer}
        onClearBuyer={clearBuyer}
        onSaveItem={saveItem}
        onDeleteStart={deleteItemStart}
        onDeleteConfirm={deleteItemNow}
      />
    </RegistrationScreen>
  );
}
