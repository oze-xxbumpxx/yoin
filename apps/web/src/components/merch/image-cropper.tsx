import { useCallback, useEffect, useRef, useState } from "react";
import type { ChangeEvent, PointerEvent as ReactPointerEvent } from "react";
import { Button } from "../ui/button";
import { cn } from "../ui/utils";

const maxImageEdge = 1200;
const maxJpegBytes = 2 * 1024 * 1024;
const firstJpegQuality = 0.85;
const retryJpegQuality = 0.7;
const minimumFrameFraction = 0.05;
const initialFrame = { x: 0.1, y: 0.2, width: 0.8, height: 0.6 } as const;

type CropFrame = { x: number; y: number; width: number; height: number };
type CropSourceRect = { x: number; y: number; width: number; height: number };

/** `width`と`height`は出力JPEGのピクセル寸法、`crop`はもとの画像のピクセル寸法。 */
export type ImageCropResult = {
  blob: Blob;
  width: number;
  height: number;
  source: File | Blob;
  sourceWidth: number;
  sourceHeight: number;
  crop: CropSourceRect;
};

type ImageCropperProps = {
  initialImage?: File | Blob | null;
  onCrop: (result: ImageCropResult) => void;
  className?: string;
};

type LoadedImage = {
  source: File | Blob;
  bitmap: ImageBitmap;
  width: number;
  height: number;
  objectUrl: string | null;
};

type ResizeMode = "northWest" | "northEast" | "southWest" | "southEast";
type DragMode = "move" | ResizeMode;
type DragState = { pointerId: number; mode: DragMode; startClientX: number; startClientY: number; startFrame: CropFrame };

function clamp(value: number, minimum: number, maximum: number) {
  return Math.min(Math.max(value, minimum), maximum);
}

function moveFrame(start: CropFrame, dx: number, dy: number): CropFrame {
  return {
    ...start,
    x: clamp(start.x + dx, 0, 1 - start.width),
    y: clamp(start.y + dy, 0, 1 - start.height),
  };
}

function resizeFrame(start: CropFrame, mode: ResizeMode, dx: number, dy: number): CropFrame {
  const right = start.x + start.width;
  const bottom = start.y + start.height;
  let { x, y, width, height } = start;
  if (mode === "northWest" || mode === "southWest") {
    x = clamp(x + dx, 0, right - minimumFrameFraction);
    width = right - x;
  } else {
    width = clamp(width + dx, minimumFrameFraction, 1 - x);
  }
  if (mode === "northWest" || mode === "northEast") {
    y = clamp(y + dy, 0, bottom - minimumFrameFraction);
    height = bottom - y;
  } else {
    height = clamp(height + dy, minimumFrameFraction, 1 - y);
  }
  return { x, y, width, height };
}

function cropSourceRect(frame: CropFrame, imageWidth: number, imageHeight: number): CropSourceRect {
  const x = clamp(Math.round(frame.x * imageWidth), 0, imageWidth - 1);
  const y = clamp(Math.round(frame.y * imageHeight), 0, imageHeight - 1);
  const right = clamp(Math.round((frame.x + frame.width) * imageWidth), x + 1, imageWidth);
  const bottom = clamp(Math.round((frame.y + frame.height) * imageHeight), y + 1, imageHeight);
  return { x, y, width: right - x, height: bottom - y };
}

function canvasToBlob(canvas: HTMLCanvasElement, quality: number) {
  return new Promise<Blob>((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (blob === null) reject(new Error("JPEG conversion failed"));
      else resolve(blob);
    }, "image/jpeg", quality);
  });
}

async function renderCroppedJpeg(bitmap: ImageBitmap, frame: CropFrame) {
  const crop = cropSourceRect(frame, bitmap.width, bitmap.height);
  const scale = Math.min(1, maxImageEdge / Math.max(crop.width, crop.height));
  const width = Math.max(1, Math.round(crop.width * scale));
  const height = Math.max(1, Math.round(crop.height * scale));
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext("2d");
  if (context === null) throw new Error("Canvas 2D is unavailable");
  context.drawImage(bitmap, crop.x, crop.y, crop.width, crop.height, 0, 0, width, height);
  let blob = await canvasToBlob(canvas, firstJpegQuality);
  if (blob.size > maxJpegBytes) blob = await canvasToBlob(canvas, retryJpegQuality);
  return { blob, width, height, crop };
}

function createImageObjectUrl(source: File | Blob) {
  try {
    return typeof URL.createObjectURL === "function" ? URL.createObjectURL(source) : null;
  } catch {
    return null;
  }
}

function disposeImage(image: LoadedImage) {
  image.bitmap.close();
  if (image.objectUrl !== null && typeof URL.revokeObjectURL === "function") URL.revokeObjectURL(image.objectUrl);
}

function capturePointer(target: HTMLElement, pointerId: number) {
  if (typeof target.setPointerCapture !== "function") return;
  try {
    target.setPointerCapture(pointerId);
  } catch {
    return;
  }
}

const corners: { mode: ResizeMode; label: string; className: string }[] = [
  { mode: "northWest", label: "左上を動かして大きさを変える", className: "-left-5 -top-5 cursor-nwse-resize" },
  { mode: "northEast", label: "右上を動かして大きさを変える", className: "-right-5 -top-5 cursor-nesw-resize" },
  { mode: "southWest", label: "左下を動かして大きさを変える", className: "-bottom-5 -left-5 cursor-nesw-resize" },
  { mode: "southEast", label: "右下を動かして大きさを変える", className: "-bottom-5 -right-5 cursor-nwse-resize" },
];

export function ImageCropper({ initialImage = null, onCrop, className }: ImageCropperProps) {
  const [image, setImage] = useState<LoadedImage | null>(null);
  const [frame, setFrame] = useState<CropFrame>({ ...initialFrame });
  const [editorOpen, setEditorOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [cropping, setCropping] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const imageRef = useRef<LoadedImage | null>(null);
  const stageRef = useRef<HTMLDivElement | null>(null);
  const dragRef = useRef<DragState | null>(null);
  const loadIdRef = useRef(0);

  const replaceImage = useCallback((next: LoadedImage | null) => {
    const previous = imageRef.current;
    imageRef.current = next;
    setImage(next);
    if (previous !== null && previous !== next) disposeImage(previous);
  }, []);

  const loadImage = useCallback(async (source: File | Blob) => {
    const loadId = loadIdRef.current + 1;
    loadIdRef.current = loadId;
    setLoading(true);
    setError(null);
    try {
      if (typeof createImageBitmap !== "function") throw new Error("createImageBitmap is unavailable");
      const bitmap = await createImageBitmap(source);
      if (loadId !== loadIdRef.current) {
        bitmap.close();
        return;
      }
      replaceImage({ source, bitmap, width: bitmap.width, height: bitmap.height, objectUrl: createImageObjectUrl(source) });
      setFrame({ ...initialFrame });
      setEditorOpen(true);
    } catch {
      if (loadId === loadIdRef.current) {
        setError("この写真は読み込めません。別の写真を選んでください。");
        setEditorOpen(false);
      }
    } finally {
      if (loadId === loadIdRef.current) setLoading(false);
    }
  }, [replaceImage]);

  useEffect(() => {
    if (initialImage === null || initialImage === imageRef.current?.source) return;
    void loadImage(initialImage);
  }, [initialImage, loadImage]);

  useEffect(() => () => {
    loadIdRef.current += 1;
    if (imageRef.current !== null) {
      disposeImage(imageRef.current);
      imageRef.current = null;
    }
  }, []);

  function selectImage(event: ChangeEvent<HTMLInputElement>) {
    const file = event.currentTarget.files?.[0] ?? null;
    event.currentTarget.value = "";
    if (file !== null) void loadImage(file);
  }

  function beginDrag(event: ReactPointerEvent<HTMLElement>, mode: DragMode) {
    if (image === null) return;
    event.preventDefault();
    event.stopPropagation();
    dragRef.current = { pointerId: event.pointerId, mode, startClientX: event.clientX, startClientY: event.clientY, startFrame: frame };
    capturePointer(event.currentTarget, event.pointerId);
  }

  function moveDrag(event: ReactPointerEvent<HTMLElement>) {
    const drag = dragRef.current;
    const stage = stageRef.current;
    if (drag === null || stage === null || drag.pointerId !== event.pointerId) return;
    const rect = stage.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;
    event.preventDefault();
    const dx = (event.clientX - drag.startClientX) / rect.width;
    const dy = (event.clientY - drag.startClientY) / rect.height;
    const next = drag.mode === "move" ? moveFrame(drag.startFrame, dx, dy) : resizeFrame(drag.startFrame, drag.mode, dx, dy);
    setFrame(next);
  }

  function endDrag(event: ReactPointerEvent<HTMLElement>) {
    if (dragRef.current?.pointerId === event.pointerId) dragRef.current = null;
  }

  async function crop() {
    if (image === null || cropping) return;
    setCropping(true);
    setError(null);
    try {
      const rendered = await renderCroppedJpeg(image.bitmap, frame);
      if (rendered.blob.size > maxJpegBytes) {
        setError("切り抜いた写真が2MBを超えています。枠を小さくしてください。");
        return;
      }
      onCrop({
        blob: rendered.blob,
        width: rendered.width,
        height: rendered.height,
        source: image.source,
        sourceWidth: image.width,
        sourceHeight: image.height,
        crop: rendered.crop,
      });
      setEditorOpen(false);
    } catch {
      setError("この写真は切り抜けません。別の写真を選んでください。");
    } finally {
      setCropping(false);
    }
  }

  return (
    <div className={cn("space-y-2", className)}>
      <label data-press-kind="filled" className="flex min-h-36 w-full cursor-pointer flex-col items-center justify-center gap-2 rounded-2xl border border-dashed border-border bg-card px-4 py-6 text-center transition-colors hover:border-accent focus-within:outline-2 focus-within:outline-offset-4 focus-within:outline-ring">
        <input type="file" accept="image/*" className="sr-only" onChange={selectImage} disabled={loading} />
        <svg aria-hidden="true" viewBox="0 0 32 26" className="h-8 w-9 text-muted-foreground" fill="none" stroke="currentColor" strokeWidth="1.8">
          <rect x="2" y="3" width="28" height="20" rx="3" /><circle cx="10" cy="9" r="2" /><path d="m5 21 7-7 5 5 4-4 6 6" />
        </svg>
        <span className="text-[15px] font-bold">{image === null ? "写真を追加（任意）" : "写真を選び直す"}</span>
        <span className="text-[13px] text-muted-foreground">スクリーンショットから切り抜く</span>
      </label>
      {image !== null && !editorOpen ? <Button type="button" variant="secondary" className="w-full" onClick={() => setEditorOpen(true)}>切り抜きに戻る</Button> : null}
      {loading ? <p className="text-[13px] text-muted-foreground">写真を読み込んでいます</p> : null}
      {error !== null && !editorOpen ? <p role="alert" className="rounded-xl bg-danger-soft px-3 py-2 text-[13px] text-destructive">{error}</p> : null}
      {image !== null && editorOpen ? (
        <div role="dialog" aria-modal="true" aria-label="写真の切り抜き" className="fixed inset-0 z-50 flex flex-col bg-background">
          <div className="flex items-center gap-3 px-4 pt-[max(1rem,env(safe-area-inset-top))]">
            <button type="button" aria-label="閉じる" onClick={() => setEditorOpen(false)} className="grid size-11 shrink-0 place-items-center rounded-full bg-secondary text-2xl leading-none text-secondary-foreground focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-ring">
              <span aria-hidden="true">×</span>
            </button>
            <div>
              <h2 className="text-lg font-bold">写真の切り抜き</h2>
              <p className="text-[13px] text-muted-foreground">枠を動かし、四隅で大きさを変えられます</p>
            </div>
          </div>
          <div className="flex min-h-0 flex-1 items-center justify-center overflow-hidden px-4 py-4">
            <div
              ref={stageRef}
              data-crop-stage=""
              className="relative touch-none select-none"
              style={{
                aspectRatio: `${image.width} / ${image.height}`,
                width: `min(calc(100vw - 2rem), calc((100vh - 13rem) * ${image.width / image.height}))`,
              }}
              onPointerMove={moveDrag}
              onPointerUp={endDrag}
              onPointerCancel={endDrag}
            >
              <img src={image.objectUrl ?? ""} alt="" width={image.width} height={image.height} draggable={false} className="block size-full object-contain" />
              <div className="absolute inset-0">
                <div
                  data-crop-frame=""
                  className="absolute cursor-move touch-none rounded-sm border-2 border-accent"
                  style={{
                    left: `${frame.x * 100}%`, top: `${frame.y * 100}%`, width: `${frame.width * 100}%`, height: `${frame.height * 100}%`,
                    boxShadow: "0 0 0 9999px rgb(0 0 0 / 58%)",
                  }}
                  onPointerDown={(event) => beginDrag(event, "move")}
                >
                  {corners.map((corner) => (
                    <button
                      key={corner.mode}
                      type="button"
                      aria-label={corner.label}
                      data-crop-corner={corner.mode}
                      data-no-press-feedback
                      className={cn("absolute z-10 size-11 touch-none rounded-full border-2 border-accent bg-background shadow-sm focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring", corner.className)}
                      onPointerDown={(event) => beginDrag(event, corner.mode)}
                    />
                  ))}
                </div>
              </div>
            </div>
          </div>
          {error !== null ? <p role="alert" className="mx-4 mb-3 rounded-xl bg-danger-soft px-3 py-2 text-[13px] text-destructive">{error}</p> : null}
          <div className="px-4 pb-[max(1rem,env(safe-area-inset-bottom))]">
            <Button type="button" className="w-full" disabled={cropping} onClick={() => void crop()}>{cropping ? "切り抜いています" : "切り抜く"}</Button>
          </div>
        </div>
      ) : null}
    </div>
  );
}
