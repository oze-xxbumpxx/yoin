// @vitest-environment jsdom
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ImageCropper } from "../../../src/components/merch/image-cropper";
import type { ImageCropResult } from "../../../src/components/merch/image-cropper";

const maxJpegBytes = 2 * 1024 * 1024;

type OnCrop = (result: ImageCropResult) => void;

function makeBitmap(width: number, height: number) {
  return { width, height, close: vi.fn() } as unknown as ImageBitmap;
}

function makeFile() {
  return new File([new Uint8Array([1, 2, 3])], "official-list.png", {
    type: "image/png",
  });
}

function mockCanvas(blobSizes: number[]) {
  const drawImage = vi.fn();
  const qualities: number[] = [];
  const mimeTypes: string[] = [];
  const context = { drawImage } as unknown as CanvasRenderingContext2D;
  const toBlob = vi.fn(
    (callback: BlobCallback, mimeType?: string, quality?: unknown) => {
      mimeTypes.push(mimeType ?? "");
      qualities.push(typeof quality === "number" ? quality : Number.NaN);
      const size = blobSizes.shift() ?? 100;
      callback(new Blob([new Uint8Array(size)], { type: "image/jpeg" }));
    },
  );
  const canvas = {
    width: 0,
    height: 0,
    getContext: vi.fn(() => context),
    toBlob,
  } as unknown as HTMLCanvasElement;
  const createElement = document.createElement.bind(document);
  vi.spyOn(document, "createElement").mockImplementation(((
    tagName: string,
    options?: ElementCreationOptions,
  ) => {
    if (tagName === "canvas") return canvas;
    return createElement(tagName, options);
  }) as typeof document.createElement);
  return { canvas, drawImage, qualities, mimeTypes };
}

function fileInput(container: HTMLElement) {
  const input = container.querySelector<HTMLInputElement>("input[type='file']");
  if (input === null) throw new Error("file input is missing");
  return input;
}

async function openCropper(width: number, height: number) {
  const file = makeFile();
  const bitmap = makeBitmap(width, height);
  const createImageBitmapMock = vi.fn(async (_source: Blob) => bitmap);
  vi.stubGlobal("createImageBitmap", createImageBitmapMock);
  const onCrop = vi.fn<OnCrop>();
  const view = render(<ImageCropper onCrop={onCrop} />);
  fireEvent.change(fileInput(view.container), { target: { files: [file] } });
  await screen.findByRole("dialog", { name: "写真の切り抜き" });
  return { file, bitmap, createImageBitmapMock, onCrop, view };
}

function cropFrame() {
  const frame = document.querySelector<HTMLElement>("[data-crop-frame]");
  if (frame === null) throw new Error("crop frame is missing");
  return frame;
}

function cropStage() {
  const stage = document.querySelector<HTMLElement>("[data-crop-stage]");
  if (stage === null) throw new Error("crop stage is missing");
  return stage;
}

function stageRect(width: number, height: number) {
  return {
    x: 0,
    y: 0,
    width,
    height,
    top: 0,
    right: width,
    bottom: height,
    left: 0,
    toJSON: () => ({}),
  } as DOMRect;
}

function mockStageRect(width: number, height: number) {
  vi.spyOn(cropStage(), "getBoundingClientRect").mockReturnValue(
    stageRect(width, height),
  );
}

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("ImageCropper", () => {
  it("MW-02: 読めない写真ではエラーを出し、切り抜き結果を返さない", async () => {
    const createImageBitmapMock = vi.fn(async (_source: Blob) => {
      throw new Error("decode failed");
    });
    vi.stubGlobal("createImageBitmap", createImageBitmapMock);
    const onCrop = vi.fn<OnCrop>();
    const view = render(<ImageCropper onCrop={onCrop} />);

    fireEvent.change(fileInput(view.container), {
      target: { files: [makeFile()] },
    });

    expect(await screen.findByText("この写真は読み込めません。別の写真を選んでください。")).toBeTruthy();
    expect(screen.queryByRole("dialog", { name: "写真の切り抜き" })).toBeNull();
    expect(onCrop).not.toHaveBeenCalled();
  });

  it("切り抜けない写真では次の操作を示すエラーを出し、切り抜き結果を返さない", async () => {
    const { onCrop } = await openCropper(1600, 800);
    const canvasMock = mockCanvas([100]);
    canvasMock.drawImage.mockImplementation(() => {
      throw new Error("draw failed");
    });

    fireEvent.click(screen.getByRole("button", { name: "切り抜く" }));

    expect(await screen.findByText("この写真は切り抜けません。別の写真を選んでください。")).toBeTruthy();
    expect(onCrop).not.toHaveBeenCalled();
  });

  it("MW-03: 横長の写真で指の操作と同じPointer Eventsで枠を動かし、右下で大きさを変えて切り抜く", async () => {
    const { bitmap, onCrop } = await openCropper(1600, 800);
    const canvasMock = mockCanvas([100]);
    mockStageRect(800, 400);

    fireEvent.pointerDown(cropFrame(), {
      pointerId: 1,
      pointerType: "touch",
      clientX: 400,
      clientY: 200,
    });
    fireEvent.pointerMove(cropFrame(), {
      pointerId: 1,
      pointerType: "touch",
      clientX: 480,
      clientY: 240,
    });
    fireEvent.pointerUp(cropFrame(), {
      pointerId: 1,
      pointerType: "touch",
      clientX: 480,
      clientY: 240,
    });
    const corner = screen.getByLabelText("右下を動かして大きさを変える");
    fireEvent.pointerDown(corner, {
      pointerId: 2,
      pointerType: "touch",
      clientX: 600,
      clientY: 300,
    });
    fireEvent.pointerMove(corner, {
      pointerId: 2,
      pointerType: "touch",
      clientX: 520,
      clientY: 260,
    });
    fireEvent.pointerUp(corner, {
      pointerId: 2,
      pointerType: "touch",
      clientX: 520,
      clientY: 260,
    });
    fireEvent.click(screen.getByRole("button", { name: "切り抜く" }));

    await waitFor(() => expect(onCrop).toHaveBeenCalledTimes(1));
    expect(canvasMock.drawImage).toHaveBeenCalledWith(
      bitmap,
      320,
      240,
      1120,
      400,
      0,
      0,
      1120,
      400,
    );
    expect(onCrop.mock.calls[0]?.[0].crop).toEqual({
      x: 320,
      y: 240,
      width: 1120,
      height: 400,
    });
  });

  it("MW-03: 縦長の写真でマウスのPointer Eventsでも枠を動かし、左上で大きさを変えて切り抜く", async () => {
    const { bitmap, onCrop } = await openCropper(800, 1600);
    const canvasMock = mockCanvas([100]);
    mockStageRect(400, 800);

    fireEvent.pointerDown(cropFrame(), {
      pointerId: 1,
      pointerType: "mouse",
      clientX: 200,
      clientY: 400,
      button: 0,
    });
    fireEvent.pointerMove(cropFrame(), {
      pointerId: 1,
      pointerType: "mouse",
      clientX: 160,
      clientY: 320,
      button: 0,
    });
    fireEvent.pointerUp(cropFrame(), {
      pointerId: 1,
      pointerType: "mouse",
      clientX: 160,
      clientY: 320,
      button: 0,
    });
    const corner = screen.getByLabelText("左上を動かして大きさを変える");
    fireEvent.pointerDown(corner, {
      pointerId: 2,
      pointerType: "mouse",
      clientX: 100,
      clientY: 200,
      button: 0,
    });
    fireEvent.pointerMove(corner, {
      pointerId: 2,
      pointerType: "mouse",
      clientX: 140,
      clientY: 280,
      button: 0,
    });
    fireEvent.pointerUp(corner, {
      pointerId: 2,
      pointerType: "mouse",
      clientX: 140,
      clientY: 280,
      button: 0,
    });
    fireEvent.click(screen.getByRole("button", { name: "切り抜く" }));

    await waitFor(() => expect(onCrop).toHaveBeenCalledTimes(1));
    expect(canvasMock.drawImage).toHaveBeenCalledWith(
      bitmap,
      80,
      320,
      560,
      800,
      0,
      0,
      560,
      800,
    );
    expect(onCrop.mock.calls[0]?.[0].crop).toEqual({
      x: 80,
      y: 320,
      width: 560,
      height: 800,
    });
  });

  it.each([
    [
      "左上を動かして大きさを変える",
      150,
      125,
      { x: 300, y: 250, width: 1500, height: 550 },
    ],
    [
      "右上を動かして大きさを変える",
      150,
      125,
      { x: 200, y: 250, width: 1700, height: 550 },
    ],
    [
      "左下を動かして大きさを変える",
      150,
      125,
      { x: 300, y: 200, width: 1500, height: 650 },
    ],
    [
      "右下を動かして大きさを変える",
      150,
      125,
      { x: 200, y: 200, width: 1700, height: 650 },
    ],
  ])(
    "MW-03: %sで枠の大きさを変えられる",
    async (label, clientX, clientY, expected) => {
      const { bitmap, onCrop } = await openCropper(2000, 1000);
      const canvasMock = mockCanvas([100]);
      mockStageRect(1000, 500);
      const corner = screen.getByLabelText(label);

      fireEvent.pointerDown(corner, {
        pointerId: 1,
        pointerType: "mouse",
        clientX: 100,
        clientY: 100,
        button: 0,
      });
      fireEvent.pointerMove(corner, {
        pointerId: 1,
        pointerType: "mouse",
        clientX,
        clientY,
        button: 0,
      });
      fireEvent.pointerUp(corner, {
        pointerId: 1,
        pointerType: "mouse",
        clientX,
        clientY,
        button: 0,
      });
      fireEvent.click(screen.getByRole("button", { name: "切り抜く" }));

      await waitFor(() => expect(onCrop).toHaveBeenCalledTimes(1));
      expect(canvasMock.drawImage).toHaveBeenCalledWith(
        bitmap,
        expected.x,
        expected.y,
        expected.width,
        expected.height,
        0,
        0,
        Math.min(expected.width, 1200),
        expect.any(Number),
      );
    },
  );

  it.each([
    [3000, 1000, 1200, 300],
    [1000, 3000, 533, 1200],
    [100, 50, 80, 30],
  ])(
    "MW-04: %dx%dの写真の切り抜きは長い辺1200pxまでで%dx%dになる",
    async (width, height, outputWidth, outputHeight) => {
      const { bitmap, onCrop } = await openCropper(width, height);
      const canvasMock = mockCanvas([100]);

      fireEvent.click(screen.getByRole("button", { name: "切り抜く" }));

      await waitFor(() => expect(onCrop).toHaveBeenCalledTimes(1));
      expect(canvasMock.canvas.width).toBe(outputWidth);
      expect(canvasMock.canvas.height).toBe(outputHeight);
      expect(canvasMock.drawImage).toHaveBeenCalledWith(
        bitmap,
        expect.any(Number),
        expect.any(Number),
        expect.any(Number),
        expect.any(Number),
        0,
        0,
        outputWidth,
        outputHeight,
      );
      expect(onCrop.mock.calls[0]?.[0].width).toBe(outputWidth);
      expect(onCrop.mock.calls[0]?.[0].height).toBe(outputHeight);
    },
  );

  it("MW-05: 質0.85で2MBを超えたら質0.7でもう一度試し、小さければ返す", async () => {
    const { onCrop } = await openCropper(1600, 800);
    const canvasMock = mockCanvas([maxJpegBytes + 1, 100]);

    fireEvent.click(screen.getByRole("button", { name: "切り抜く" }));

    await waitFor(() => expect(onCrop).toHaveBeenCalledTimes(1));
    expect(canvasMock.qualities).toEqual([0.85, 0.7]);
    expect(canvasMock.mimeTypes).toEqual(["image/jpeg", "image/jpeg"]);
    expect(onCrop.mock.calls[0]?.[0].blob.size).toBe(100);
  });

  it("MW-05: 質0.7でも2MBを超えたらエラーを出し、切り抜き結果を返さない", async () => {
    const { onCrop } = await openCropper(1600, 800);
    const canvasMock = mockCanvas([maxJpegBytes + 1, maxJpegBytes + 1]);

    fireEvent.click(screen.getByRole("button", { name: "切り抜く" }));

    expect(
      await screen.findByText(
        "切り抜いた写真が2MBを超えています。枠を小さくしてください。",
      ),
    ).toBeTruthy();
    expect(canvasMock.qualities).toEqual([0.85, 0.7]);
    expect(onCrop).not.toHaveBeenCalled();
  });

  it("MW-06: 写真を選び直さずに2回切り抜き、もとの画像を親へ返す", async () => {
    const { file, createImageBitmapMock, onCrop } = await openCropper(
      1600,
      800,
    );
    mockCanvas([100, 100]);

    fireEvent.click(screen.getByRole("button", { name: "切り抜く" }));
    await waitFor(() => expect(onCrop).toHaveBeenCalledTimes(1));
    fireEvent.click(await screen.findByRole("button", { name: "切り抜きに戻る" }));
    fireEvent.click(screen.getByRole("button", { name: "切り抜く" }));
    await waitFor(() => expect(onCrop).toHaveBeenCalledTimes(2));
    expect(createImageBitmapMock).toHaveBeenCalledTimes(1);
    expect(onCrop.mock.calls[0]?.[0].source).toBe(file);
    expect(onCrop.mock.calls[1]?.[0].source).toBe(file);
  });


  it("切り抜いたら切り抜きの画面を閉じて、結果が見える画面へ戻る", async () => {
    const { onCrop } = await openCropper(1600, 800);
    mockCanvas([100]);

    fireEvent.click(screen.getByRole("button", { name: "切り抜く" }));

    await waitFor(() => expect(screen.queryByRole("dialog", { name: "写真の切り抜き" })).toBeNull());
    expect(onCrop).toHaveBeenCalledTimes(1);
  });

  it("閉じても同じ写真を保ち、「切り抜きに戻る」で同じ切り抜きへ戻れる", async () => {
    const { createImageBitmapMock } = await openCropper(1600, 800);

    fireEvent.click(screen.getByRole("button", { name: "閉じる" }));
    expect(screen.queryByRole("dialog", { name: "写真の切り抜き" })).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "切り抜きに戻る" }));

    expect(screen.getByRole("dialog", { name: "写真の切り抜き" })).toBeTruthy();
    expect(createImageBitmapMock).toHaveBeenCalledTimes(1);
  });

  it("親から渡した初期画像を読み、選び直さずに切り抜ける", async () => {
    const file = makeFile();
    const bitmap = makeBitmap(1600, 800);
    const createImageBitmapMock = vi.fn(async (_source: Blob) => bitmap);
    vi.stubGlobal("createImageBitmap", createImageBitmapMock);
    const onCrop = vi.fn<OnCrop>();
    mockCanvas([100]);

    render(<ImageCropper initialImage={file} onCrop={onCrop} />);
    await screen.findByRole("dialog", { name: "写真の切り抜き" });
    fireEvent.click(screen.getByRole("button", { name: "切り抜く" }));

    await waitFor(() => expect(onCrop).toHaveBeenCalledTimes(1));
    expect(createImageBitmapMock).toHaveBeenCalledWith(file);
    expect(onCrop.mock.calls[0]?.[0].source).toBe(file);
    expect(onCrop.mock.calls[0]?.[0].sourceWidth).toBe(1600);
    expect(onCrop.mock.calls[0]?.[0].sourceHeight).toBe(800);
  });
});
