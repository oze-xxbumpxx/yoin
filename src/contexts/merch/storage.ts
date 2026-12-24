export type MerchStorageValue = ArrayBuffer | ArrayBufferView | ReadableStream | string | Blob;

export type MerchStorageObject = {
  body: ReadableStream | ArrayBuffer;
  size: number;
  etag: string;
  httpEtag: string;
  writeHttpMetadata(headers: Headers): void;
};

export type MerchStorageList = {
  objects: { key: string }[];
  truncated: boolean;
  cursor?: string;
};

/** 権限とキーの形の確かめは呼び出し側が行い、この口はキーをそのままR2へ渡す。 */
export interface MerchStorage {
  put(
    key: string,
    value: MerchStorageValue,
    options?: { httpMetadata?: { contentType?: string } },
  ): Promise<unknown>;
  get(key: string): Promise<MerchStorageObject | null>;
  delete(keys: string | string[]): Promise<void>;
  list(options?: { prefix?: string; cursor?: string; limit?: number }): Promise<MerchStorageList>;
}
