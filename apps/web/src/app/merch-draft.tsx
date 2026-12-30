import { useEffect, useRef, useState } from "react";
import type { Dispatch, FormEvent, RefObject, SetStateAction } from "react";
import { Link, useNavigate, useParams } from "react-router";
import { useQueryClient } from "@tanstack/react-query";
import { ImageCropper } from "../components/merch/image-cropper";
import type { ImageCropResult } from "../components/merch/image-cropper";
import { Button } from "../components/ui/button";
import { SegmentedControl } from "../components/ui/segmented-control";
import { appQueryKeys, merchInvalidationKeys } from "./app-cache";
import { useCatalogApi } from "./concert-screen-utils";
import type { MerchDraft, MerchDraftPatchInput, MerchOwner } from "./merch-api";
import {
  createMerchPreviewUrl,
  merchDraftMatchesConcert,
  merchImageLimitError,
  parseMerchPrice,
} from "./merch-utils";
import { RegistrationError } from "./registration";
import type { Session } from "./session";
import type { ConcertDetail } from "./registration";
import { ActionProgress, fieldClass, labelClass, newRequestId, Notice, RegistrationScreen, registrationMessage, useAction } from "./registration-screen";
import { useSession } from "./session-provider";
import { useModalDialog } from "./use-modal-dialog";

const merchNameMax = 200;
const nameTooLongError = "品名は200字までです。";
const ownerCapacityMessage = "この登録先には、これ以上品目を追加できません。";
const photoLimitMessage = "今は写真を追加できません。";
const draftChangedMessage = "ほかの画面で下書きが変わりました。最新の内容を確かめてから、もう一度確定してください。";

type OwnerKind = MerchOwner["kind"];
type DesiredDraft = {
  name: string;
  price: number | null;
  owner: MerchOwner;
  crop: ImageCropResult | null;
  clearImage: boolean;
};
type DraftAttempt = {
  draftId: string;
  itemId: string;
  created: boolean;
  upload: { crop: ImageCropResult; uploadKey: string } | null;
  saved: DesiredDraft | null;
  confirmUncertain: boolean;
  external: boolean;
};
type LoadState =
  | { kind: "loading" }
  | { kind: "error"; message: string }
  | { kind: "missing"; missing: "concert" | "draft" }
  | { kind: "ready"; concert: ConcertDetail; draft: MerchDraft | null };

function createAttempt(draftId: string | undefined): DraftAttempt {
  return {
    draftId: draftId ?? newRequestId(),
    itemId: newRequestId(),
    created: draftId !== undefined,
    upload: null,
    saved: null,
    confirmUncertain: false,
    external: draftId !== undefined,
  };
}

function createNextAttempt(): DraftAttempt {
  return { draftId: newRequestId(), itemId: newRequestId(), created: false, upload: null, saved: null, confirmUncertain: false, external: false };
}

function sameDesired(left: DesiredDraft, right: DesiredDraft) {
  return left.name === right.name && left.price === right.price &&
    left.owner.kind === right.owner.kind && left.owner.id === right.owner.id && left.crop === right.crop &&
    left.clearImage === right.clearImage;
}

function sameOwner(left: MerchOwner, right: MerchOwner) {
  return left.kind === right.kind && left.id === right.id;
}

function imageChanged(desired: DesiredDraft, saved: DesiredDraft | null) {
  if (saved === null) return desired.crop !== null || desired.clearImage;
  return desired.crop !== saved.crop || desired.clearImage !== saved.clearImage;
}

function patchForDesired(desired: DesiredDraft, saved: DesiredDraft | null, uploadKey: string | undefined): MerchDraftPatchInput {
  const patch: MerchDraftPatchInput = {};
  if (saved === null || desired.name !== saved.name) patch.name = desired.name;
  if (saved === null || desired.price !== saved.price) patch.price = desired.price;
  if (saved === null || !sameOwner(desired.owner, saved.owner)) patch.owner = desired.owner;
  if (imageChanged(desired, saved)) {
    if (desired.crop !== null && uploadKey !== undefined) patch.uploadKey = uploadKey;
    else if (desired.clearImage) patch.uploadKey = null;
  }
  return patch;
}

function serverDraftMatches(
  draft: MerchDraft,
  desired: DesiredDraft,
  baselineImageUrl: string | null,
  imageWasChanged: boolean,
) {
  if (draft.name !== desired.name || draft.price !== desired.price || !sameOwner(draft.owner, desired.owner)) return false;
  if (desired.clearImage) return draft.imageUrl === null;
  if (desired.crop !== null && imageWasChanged) return draft.imageUrl !== null;
  return draft.imageUrl === baselineImageUrl;
}

function ownerCapacityError(error: unknown) {
  return error instanceof RegistrationError && error.code === "invalid_input" &&
    error.errors.some((entry) => entry.path === "owner" && entry.code === "too_big");
}

function screenErrorMessage(error: unknown) {
  if (error instanceof RegistrationError && error.code === "not_found") return "下書きか公演が見つかりません。";
  return registrationMessage(error);
}

type CatalogApi = NonNullable<ReturnType<typeof useCatalogApi>>;
type SaveDraftResult =
  | { kind: "saved"; draft: MerchDraft }
  | { kind: "image_limit" }
  | { kind: "missing" };

function merchListPath(groupId: string, concertId: string) {
  return `/groups/${encodeURIComponent(groupId)}/concerts/${encodeURIComponent(concertId)}/merch`;
}

function FieldError({ id, children }: { id: string; children: string }) {
  return (
    <p id={id} role="alert" className="mt-2 flex items-start gap-2 rounded-2xl bg-danger-soft px-4 py-3 text-[15px] text-destructive">
      <svg aria-hidden="true" viewBox="0 0 16 16" className="mt-0.5 size-4 shrink-0" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round"><circle cx="8" cy="8" r="6" /><path d="M8 4.8v0.1m0 1.6v4" /></svg>
      <span>{children}</span>
    </p>
  );
}

function ContinueCropDialog({ open, onContinue, onFinish }: {
  open: boolean;
  onContinue: () => void;
  onFinish: () => void;
}) {
  const continueButtonRef = useRef<HTMLButtonElement | null>(null);
  const dialogRef = useModalDialog(open, continueButtonRef);

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby="continue-crop-title"
      aria-describedby="continue-crop-description"
      className="m-auto max-h-[calc(100dvh-2rem)] w-[calc(100vw-2rem)] max-w-sm overflow-y-auto rounded-lg border-0 bg-card p-4 text-foreground shadow-[0_8px_24px_rgb(0_0_0/0.5)] backdrop:bg-black/60"
      onCancel={(event) => event.preventDefault()}
    >
      <div className="space-y-3">
        <h2 id="continue-crop-title" className="font-bold">次の品目を切り抜きますか。</h2>
        <p id="continue-crop-description" className="text-[13px]">同じ写真を開いたまま、品名と価格だけを入れ直せます。</p>
        <div className="grid gap-3">
          <Button ref={continueButtonRef} onClick={onContinue}>同じスクショで次を切り抜く</Button>
          <Button variant="outline" onClick={onFinish}>グッズリストへ</Button>
        </div>
      </div>
    </dialog>
  );
}

function merchDraftConfirmFlow(input: {
  api: CatalogApi | null;
  groupId: string;
  concertId: string;
  attemptRef: RefObject<DraftAttempt | null>;
  name: string;
  priceInput: string;
  ownerKind: OwnerKind;
  crop: ImageCropResult | null;
  skipPhotoUpload: boolean;
  loadState: LoadState;
  photoSource: File | Blob | null;
  queryClient: ReturnType<typeof useQueryClient>;
  session: Session | null;
  navigate: ReturnType<typeof useNavigate>;
  setActionMessage: (message: string | null) => void;
  setLoadState: Dispatch<SetStateAction<LoadState>>;
  setName: Dispatch<SetStateAction<string>>;
  setPriceInput: Dispatch<SetStateAction<string>>;
  setOwnerKind: Dispatch<SetStateAction<OwnerKind>>;
  setSkipPhotoUpload: Dispatch<SetStateAction<boolean>>;
  setPhotoError: Dispatch<SetStateAction<string | null>>;
  setOwnerError: Dispatch<SetStateAction<string | null>>;
  setContinueDialogOpen: Dispatch<SetStateAction<boolean>>;
}) {
  const {
    api, groupId, concertId, attemptRef, name, priceInput, ownerKind, crop, skipPhotoUpload,
    loadState, photoSource, queryClient, session, navigate, setActionMessage, setLoadState, setName,
    setPriceInput, setOwnerKind, setSkipPhotoUpload, setPhotoError, setOwnerError, setContinueDialogOpen,
  } = input;

  function invalidateMerchData() {
    if (session === null) return;
    const keys = [...merchInvalidationKeys(session, groupId, concertId), appQueryKeys.merchDrafts(session, groupId)];
    for (const queryKey of keys) void queryClient.invalidateQueries({ queryKey });
  }

  function desiredDraft(concert: ConcertDetail, effectiveCrop: ImageCropResult | null): DesiredDraft {
    const owner: MerchOwner = ownerKind === "tour" && concert.tour !== null
      ? { kind: "tour", id: concert.tour.id }
      : { kind: "concert", id: concert.id };
    return {
      name: name.trim(),
      price: parseMerchPrice(priceInput).price,
      owner,
      crop: effectiveCrop,
      clearImage: skipPhotoUpload && effectiveCrop === null,
    };
  }

  async function uploadKeyFor(cropResult: ImageCropResult) {
    if (api === null) throw new RegistrationError(0, "unauthenticated");
    const attempt = attemptRef.current;
    if (attempt === null) throw new RegistrationError(0, "internal");
    if (attempt.upload?.crop === cropResult) return attempt.upload.uploadKey;
    const response = await api.uploadMerchImage(groupId, cropResult.blob, "image/jpeg");
    attempt.upload = { crop: cropResult, uploadKey: response.uploadKey };
    return response.uploadKey;
  }

  async function saveDraft(desired: DesiredDraft): Promise<SaveDraftResult> {
    if (api === null) throw new RegistrationError(0, "unauthenticated");
    const attempt = attemptRef.current;
    if (attempt === null) throw new RegistrationError(0, "internal");
    let uploadKey: string | undefined;
    try {
      uploadKey = desired.crop === null || !imageChanged(desired, attempt.saved) ? undefined : await uploadKeyFor(desired.crop);
    } catch (error) {
      if (merchImageLimitError(error)) {
        setPhotoError(photoLimitMessage);
        setSkipPhotoUpload(true);
        return { kind: "image_limit" };
      }
      throw error;
    }
    const input = {
      name: desired.name,
      price: desired.price,
      owner: desired.owner,
      ...(desired.crop !== null && uploadKey !== undefined ? { uploadKey } : {}),
    };
    const patchInput = patchForDesired(desired, attempt.saved, uploadKey);
    let writtenDraft: MerchDraft;
    try {
      if (!attempt.created) {
        try {
          writtenDraft = await api.createMerchDraft(groupId, { id: attempt.draftId, ...input });
        } catch (error) {
          if (!(error instanceof RegistrationError && error.code === "id_conflict")) throw error;
          writtenDraft = await api.updateMerchDraft(groupId, attempt.draftId, patchInput);
        }
        attempt.created = true;
      } else {
        writtenDraft = await api.updateMerchDraft(groupId, attempt.draftId, patchInput);
      }
    } catch (error) {
      if (merchImageLimitError(error)) {
        setPhotoError(photoLimitMessage);
        setSkipPhotoUpload(true);
        return { kind: "image_limit" };
      }
      if (attempt.confirmUncertain && error instanceof RegistrationError && error.code === "not_found") {
        const drafts = await api.merchDrafts(groupId);
        if (!drafts.some((entry) => entry.id === attempt.draftId)) return { kind: "missing" };
      }
      throw error;
    }
    attempt.saved = desired;
    invalidateMerchData();
    return { kind: "saved", draft: writtenDraft };
  }

  async function confirmDraft(attempt: DraftAttempt) {
    if (api === null) return false;
    try {
      await api.confirmMerchDraft(groupId, attempt.draftId, { itemId: attempt.itemId });
      attempt.confirmUncertain = false;
      return true;
    } catch (error) {
      if (ownerCapacityError(error)) {
        attempt.confirmUncertain = false;
        setOwnerError(ownerCapacityMessage);
        return false;
      }
      if (merchImageLimitError(error)) {
        attempt.confirmUncertain = false;
        setPhotoError(photoLimitMessage);
        setSkipPhotoUpload(true);
        return false;
      }
      attempt.confirmUncertain = true;
      throw error;
    }
  }

  function rememberServerDraft(draft: MerchDraft) {
    setLoadState((current) => current.kind === "ready" ? { ...current, draft } : current);
  }

  function adoptChangedServerDraft(attempt: DraftAttempt, draft: MerchDraft) {
    rememberServerDraft(draft);
    setName(draft.name);
    setPriceInput(draft.price?.toString() ?? "");
    setOwnerKind(draft.owner.kind);
    setSkipPhotoUpload(false);
    setPhotoError(null);
    attempt.saved = { name: draft.name, price: draft.price, owner: draft.owner, crop: null, clearImage: false };
    setActionMessage(draftChangedMessage);
  }

  function draftIsCurrent(
    attempt: DraftAttempt,
    draft: MerchDraft,
    desired: DesiredDraft,
    baselineImageUrl: string | null,
    imageWasChanged: boolean,
  ) {
    if (serverDraftMatches(draft, desired, baselineImageUrl, imageWasChanged)) {
      rememberServerDraft(draft);
      return true;
    }
    adoptChangedServerDraft(attempt, draft);
    return false;
  }

  async function saveDraftIfNeeded(attempt: DraftAttempt, desired: DesiredDraft) {
    let savedDraft: MerchDraft | null = null;
    let saveMissing = false;
    if (attempt.saved === null || !sameDesired(attempt.saved, desired)) {
      const saveResult = await saveDraft(desired);
      if (saveResult.kind === "image_limit") return { kind: "stop" as const };
      saveMissing = saveResult.kind === "missing";
      savedDraft = saveResult.kind === "saved" ? saveResult.draft : null;
    }
    return { kind: "continue" as const, savedDraft, saveMissing };
  }

  function finishConfirmedSubmit() {
    invalidateMerchData();
    if (photoSource !== null) setContinueDialogOpen(true);
    else void navigate(merchListPath(groupId, concertId));
  }

  async function submit(concert: ConcertDetail) {
    if (api === null) return;
    const attempt = attemptRef.current;
    if (attempt === null) return;
    const effectiveCrop = skipPhotoUpload ? null : crop;
    const desired = desiredDraft(concert, effectiveCrop);
    const baselineImageUrl = loadState.kind === "ready" ? loadState.draft?.imageUrl ?? null : null;
    const imageWasChanged = imageChanged(desired, attempt.saved);
    const uncertainBeforeSave = attempt.confirmUncertain;
    const saveOutcome = await saveDraftIfNeeded(attempt, desired);
    if (saveOutcome.kind === "stop") return;
    const { savedDraft, saveMissing } = saveOutcome;
    if (savedDraft !== null && attempt.external && !draftIsCurrent(attempt, savedDraft, desired, baselineImageUrl, imageWasChanged)) return;
    if (!uncertainBeforeSave && !saveMissing && savedDraft === null && attempt.external) {
      const drafts = await api.merchDrafts(groupId);
      const currentDraft = drafts.find((entry) => entry.id === attempt.draftId) ?? null;
      if (currentDraft === null) throw new RegistrationError(404, "not_found");
      if (!draftIsCurrent(attempt, currentDraft, desired, baselineImageUrl, imageWasChanged)) return;
    }
    if (!await confirmDraft(attempt)) return;
    finishConfirmedSubmit();
  }

  return { submit };
}

function MerchDraftScreen() {
  const { groupId = "", concertId = "", draftId } = useParams();
  const api = useCatalogApi();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const session = useSession();
  const action = useAction();
  const attemptRef = useRef<DraftAttempt | null>(null);
  if (attemptRef.current === null) attemptRef.current = createAttempt(draftId);
  const submittingRef = useRef(false);
  const cropPreviewUrlRef = useRef<string | null>(null);
  const [loadState, setLoadState] = useState<LoadState>({ kind: "loading" });
  const [name, setName] = useState("");
  const [priceInput, setPriceInput] = useState("");
  const [ownerKind, setOwnerKind] = useState<OwnerKind>("concert");
  const [crop, setCrop] = useState<ImageCropResult | null>(null);
  const [cropPreviewUrl, setCropPreviewUrl] = useState<string | null>(null);
  const [photoSource, setPhotoSource] = useState<File | Blob | null>(null);
  const [continuityImage, setContinuityImage] = useState<File | Blob | null>(null);
  const [cropperReset, setCropperReset] = useState(0);
  const [skipPhotoUpload, setSkipPhotoUpload] = useState(false);
  const [nameError, setNameError] = useState<string | null>(null);
  const [priceError, setPriceError] = useState<string | null>(null);
  const [ownerError, setOwnerError] = useState<string | null>(null);
  const [photoError, setPhotoError] = useState<string | null>(null);
  const [continueDialogOpen, setContinueDialogOpen] = useState(false);

  useEffect(() => {
    if (api === null) return;
    let active = true;
    setLoadState({ kind: "loading" });
    const draftsRequest = draftId === undefined ? Promise.resolve([]) : api.merchDrafts(groupId);
    void Promise.all([api.concert(groupId, concertId), draftsRequest]).then(([concert, drafts]) => {
      if (!active) return;
      const draft = draftId === undefined ? null : drafts.find((entry) => entry.id === draftId) ?? null;
      if (draftId !== undefined && (draft === null || !merchDraftMatchesConcert(draft, concert))) {
        setLoadState({ kind: "missing", missing: "draft" });
        return;
      }
      setLoadState({ kind: "ready", concert, draft });
      setName(draft?.name ?? "");
      setPriceInput(draft?.price?.toString() ?? "");
      const initialOwnerKind: OwnerKind = draft?.owner.kind ?? (concert.tour === null ? "concert" : "tour");
      setOwnerKind(initialOwnerKind);
      if (draft !== null) {
        attemptRef.current = {
          draftId: draft.id,
          itemId: newRequestId(),
          created: true,
          upload: null,
          confirmUncertain: false,
          external: true,
          saved: {
            name: draft.name,
            price: draft.price,
            owner: draft.owner,
            crop: null,
            clearImage: false,
          },
        };
      }
    }).catch((error: unknown) => {
      if (!active) return;
      if (error instanceof RegistrationError && error.status === 404 && error.code === "not_found") {
        setLoadState({ kind: "missing", missing: "concert" });
        return;
      }
      setLoadState({ kind: "error", message: screenErrorMessage(error) });
    });
    return () => { active = false; };
  }, [api, groupId, concertId, draftId]);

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
    setCropPreviewUrl(nextUrl);
    setCrop(next);
  }

  function receiveCrop(result: ImageCropResult) {
    replaceCrop(result);
    setPhotoSource(result.source);
    setSkipPhotoUpload(false);
    setPhotoError(null);
  }

  const { submit } = merchDraftConfirmFlow({
    api,
    groupId,
    concertId,
    attemptRef,
    name,
    priceInput,
    ownerKind,
    crop,
    skipPhotoUpload,
    loadState,
    photoSource,
    queryClient,
    session,
    navigate,
    setActionMessage: action.setMessage,
    setLoadState,
    setName,
    setPriceInput,
    setOwnerKind,
    setSkipPhotoUpload,
    setPhotoError,
    setOwnerError,
    setContinueDialogOpen,
  });

  function validate(concert: ConcertDetail): boolean {
    const trimmedName = name.trim();
    const parsedPrice = parseMerchPrice(priceInput);
    const nextNameError = trimmedName === "" ? "品名を入力してください。"
      : Array.from(trimmedName).length > merchNameMax ? nameTooLongError : null;
    setNameError(nextNameError);
    setPriceError(parsedPrice.error);
    setOwnerError(null);
    return nextNameError === null && parsedPrice.error === null && concert.id !== "";
  }

  function startSubmit(concert: ConcertDetail) {
    if (!validate(concert) || submittingRef.current) return;
    submittingRef.current = true;
    void action.run(async () => {
      try {
        await submit(concert);
      } finally {
        submittingRef.current = false;
      }
    }, undefined, screenErrorMessage);
  }

  function submitForm(event: FormEvent<HTMLFormElement>, concert: ConcertDetail) {
    event.preventDefault();
    startSubmit(concert);
  }

  function continueWithSamePhoto() {
    setContinueDialogOpen(false);
    setName("");
    setPriceInput("");
    setNameError(null);
    setPriceError(null);
    setOwnerError(null);
    setPhotoError(null);
    setSkipPhotoUpload(false);
    replaceCrop(null);
    setLoadState((current) => current.kind === "ready" ? { ...current, draft: null } : current);
    attemptRef.current = createNextAttempt();
    setContinuityImage(photoSource);
    setPhotoSource(null);
    setCropperReset((current) => current + 1);
  }

  if (loadState.kind === "missing") {
    const message = loadState.missing === "concert"
      ? "公演が見つかりません。すでに削除されている可能性があります。"
      : "下書きが見つかりません。すでに確定か削除されています。";
    return (
      <RegistrationScreen title="品目を追加" group back>
        <Notice message={message} />
        <Button asChild className="w-full"><Link to={`/groups/${encodeURIComponent(groupId)}/concerts/${encodeURIComponent(concertId)}`}>公演へ戻る</Link></Button>
      </RegistrationScreen>
    );
  }

  return (
    <RegistrationScreen title="品目を追加" group back>
      {loadState.kind === "loading" && <p className="text-[13px] text-muted-foreground">読み込んでいます。</p>}
      {loadState.kind === "error" && <Notice message={loadState.message} />}
      {loadState.kind === "ready" && <MerchDraftForm
        concert={loadState.concert}
        draft={loadState.draft}
        name={name}
        priceInput={priceInput}
        ownerKind={ownerKind}
        crop={crop}
        previewUrl={cropPreviewUrl ?? loadState.draft?.imageUrl ?? null}
        continuityImage={continuityImage}
        cropperReset={cropperReset}
        nameError={nameError}
        priceError={priceError}
        ownerError={ownerError}
        photoError={photoError}
        pending={action.pending}
        actionMessage={action.message}
        onNameChange={(value) => { setName(value); if (nameError !== null) setNameError(null); }}
        onPriceChange={(value) => { setPriceInput(value); if (priceError !== null) setPriceError(null); }}
        onOwnerChange={(value) => { setOwnerKind(value); setOwnerError(null); }}
        onCrop={receiveCrop}
        onSubmit={(event) => submitForm(event, loadState.concert)}
      />}
      <ContinueCropDialog open={continueDialogOpen} onContinue={continueWithSamePhoto} onFinish={() => {
        setContinueDialogOpen(false);
        void navigate(merchListPath(groupId, concertId));
      }} />
    </RegistrationScreen>
  );
}

function MerchDraftForm({ concert, draft, name, priceInput, ownerKind, crop, previewUrl, continuityImage, cropperReset, nameError, priceError, ownerError, photoError, pending, actionMessage, onNameChange, onPriceChange, onOwnerChange, onCrop, onSubmit }: {
  concert: ConcertDetail;
  draft: MerchDraft | null;
  name: string;
  priceInput: string;
  ownerKind: OwnerKind;
  crop: ImageCropResult | null;
  previewUrl: string | null;
  continuityImage: File | Blob | null;
  cropperReset: number;
  nameError: string | null;
  priceError: string | null;
  ownerError: string | null;
  photoError: string | null;
  pending: boolean;
  actionMessage: string | null;
  onNameChange: (value: string) => void;
  onPriceChange: (value: string) => void;
  onOwnerChange: (value: OwnerKind) => void;
  onCrop: (result: ImageCropResult) => void;
  onSubmit: (event: FormEvent<HTMLFormElement>) => void;
}) {
  const imageUrl = crop === null && draft !== null ? draft.imageUrl : previewUrl;
  return (
    <form noValidate className="flex flex-col gap-6" onSubmit={onSubmit}>
      <fieldset disabled={pending} className="contents">
        <legend className="sr-only">品目の入力</legend>
        <div className="space-y-3">
          {imageUrl !== null && <img src={imageUrl} alt="品目の写真" className="max-h-48 w-full rounded-2xl bg-card object-contain" />}
          <ImageCropper key={cropperReset} initialImage={continuityImage} onCrop={onCrop} />
          {photoError !== null && <FieldError id="merch-photo-error">{photoError}</FieldError>}
        </div>
        <div>
          <label className={labelClass}>品名
            <input
              className={fieldClass}
              value={name}
              autoComplete="off"
              aria-invalid={nameError !== null || undefined}
              aria-describedby={nameError === null ? undefined : "merch-name-error"}
              onChange={(event) => onNameChange(event.currentTarget.value)}
            />
          </label>
          {nameError !== null && <FieldError id="merch-name-error">{nameError}</FieldError>}
        </div>
        <div>
          <label className={labelClass}>価格（円）
            <input
              className={fieldClass}
              type="text"
              inputMode="numeric"
              pattern="[0-9]*"
              value={priceInput}
              aria-invalid={priceError !== null || undefined}
              aria-describedby={priceError === null ? undefined : "merch-price-error"}
              onChange={(event) => onPriceChange(event.currentTarget.value)}
            />
          </label>
          {priceError !== null && <FieldError id="merch-price-error">{priceError}</FieldError>}
        </div>
        <div>
          <span className={labelClass}>登録先</span>
          {concert.tour === null ? (
            <p className="mt-2 rounded-2xl bg-secondary px-4 py-3 text-[15px]">この公演</p>
          ) : (
            <SegmentedControl
              className="mt-2"
              label="登録先"
              options={[{ value: "tour", label: "ツアー" }, { value: "concert", label: "この公演" }]}
              value={ownerKind}
              onValueChange={onOwnerChange}
            />
          )}
          {ownerError !== null && <FieldError id="merch-owner-error">{ownerError}</FieldError>}
        </div>
        <Notice message={actionMessage} />
        <Button type="submit" className="w-full" aria-busy={pending} disabled={pending}>
          {pending ? <ActionProgress>追加しています</ActionProgress> : "追加"}
        </Button>
      </fieldset>
    </form>
  );
}

export function MerchDraftRoute() {
  const { groupId = "", concertId = "", draftId = "new" } = useParams();
  return <MerchDraftScreen key={`${groupId}:${concertId}:${draftId}`} />;
}
