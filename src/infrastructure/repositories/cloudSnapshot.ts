import type { SupabaseClient } from "@supabase/supabase-js";
import type { AppData } from "../../domain/entities/models";
import { blobToDataUrl, dataUrlToBlob, type SerializedAppData } from "./appDataSerialization";
import { withTimeout } from "../../utils/withTimeout";
import { getPlantImages } from "../../domain/services/photoRules";

export const PHOTO_BUCKET = "garden-images";
const PHOTO_REQUEST_TIMEOUT_MS = 20_000;
const PHOTO_BATCH_TIMEOUT_MS = 90_000;
const PHOTO_TIMEOUT_MESSAGE = "사진을 불러오는 시간이 초과되었습니다. 연결을 확인한 뒤 다시 시도해 주세요.";
export type CloudSnapshot = Omit<SerializedAppData, "photos" | "backgroundImages" | "plants"> & {
  _cloudStorageVersion?: number;
  photos: (SerializedAppData["photos"][number] & { imagePath?: string; thumbnailPath?: string })[];
  backgroundImages: (SerializedAppData["backgroundImages"][number] & { imagePath?: string | null; thumbnailPath?: string | null })[];
  plants: (Omit<SerializedAppData["plants"][number], "additionalImages"> & { imagePath?: string; additionalImages?: (NonNullable<AppData["plants"][number]["additionalImages"]>[number] & { imagePath?: string })[] })[];
};

export interface CollectionChange {
  upserts: { id: string }[];
  deleteIds: string[];
}

export function diffSnapshots(previous: CloudSnapshot | null, next: CloudSnapshot): Record<string, CollectionChange> {
  const changes: Record<string, CollectionChange> = {};
  for (const key of Object.keys(next) as (keyof SerializedAppData)[]) {
    if (!Array.isArray(next[key])) continue;
    const previousRows = (previous?.[key] ?? []) as { id: string }[];
    const oldRows = new Map(previousRows.map((row) => [row.id, JSON.stringify(row)]));
    const rows = next[key] as { id: string }[];
    const ids = new Set(rows.map((row) => row.id));
    const upserts = rows.filter((row) => oldRows.get(row.id) !== JSON.stringify(row));
    const deleteIds = [...oldRows.keys()].filter((id) => !ids.has(id));
    if (!previous || upserts.length || deleteIds.length) changes[key] = { upserts, deleteIds };
  }
  return changes;
}

async function mapImages<T, R>(items: T[], convert: (item: T) => Promise<R>): Promise<R[]> {
  const result = new Array<R>(items.length);
  let index = 0;
  await Promise.all(Array.from({ length: Math.min(4, items.length) }, async () => {
    while (index < items.length) {
      const current = index++;
      result[current] = await convert(items[current]);
    }
  }));
  return result;
}

export class CloudImages {
  private readonly paths = new WeakMap<Blob, string>();
  private readonly blobs = new Map<string, Blob>();
  private readonly plantPaths = new Map<string, string>();

  constructor(private readonly client: SupabaseClient, private readonly snapshotId: string) {}

  private async pathForBlob(blob: Blob): Promise<string> {
    const digest = await crypto.subtle.digest("SHA-256", await blob.arrayBuffer());
    const hash = Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
    return `${encodeURIComponent(this.snapshotId)}/${hash}`;
  }

  private remember(path: string, blob: Blob): void {
    this.paths.set(blob, path);
    this.blobs.set(path, blob);
  }

  private async restoreCachedImages(snapshot: CloudSnapshot, cached: AppData, signal: AbortSignal): Promise<boolean> {
    const missing = new Set<string>();
    const include = (path: string | null | undefined) => { if (path && !this.blobs.has(path)) missing.add(path); };
    for (const photo of [...snapshot.photos, ...snapshot.backgroundImages]) {
      include(photo.imagePath);
      include(photo.thumbnailPath);
    }
    for (const plant of snapshot.plants) {
      include(plant.imagePath);
      plant.additionalImages?.forEach((photo) => include(photo.imagePath));
    }
    if (!missing.size) return true;

    const candidates = new Set<Blob | string>();
    for (const photo of [...cached.photos, ...cached.backgroundImages]) {
      if (photo.imageBlob?.size) candidates.add(photo.imageBlob);
      if (photo.thumbnailBlob?.size) candidates.add(photo.thumbnailBlob);
    }
    for (const plant of cached.plants) {
      for (const photo of getPlantImages(plant)) candidates.add(photo.imageDataUrl);
    }
    await mapImages([...candidates], async (candidate) => {
      if (signal.aborted || !missing.size) return;
      try {
        const blob = typeof candidate === "string" ? dataUrlToBlob(candidate) : candidate;
        if (!blob?.size) return;
        const path = this.paths.get(blob) ?? await this.pathForBlob(blob);
        if (missing.delete(path)) this.remember(path, blob);
      } catch {
        // A cache entry that cannot be verified can still be downloaded normally.
      }
    });
    return missing.size === 0;
  }

  private async upload(blob: Blob | null): Promise<string | null> {
    if (!blob) return null;
    const known = this.paths.get(blob);
    if (known) return known;
    const path = await this.pathForBlob(blob);
    if (!this.blobs.has(path)) {
      const { error } = await this.client.storage.from(PHOTO_BUCKET).upload(path, blob, {
        contentType: blob.type || "application/octet-stream", upsert: false
      });
      // Content-addressed files are immutable; another client may have uploaded the same file.
      if (error && String(error.statusCode) !== "409" && !error.message.toLowerCase().includes("already exists")) {
        throw new Error(`사진을 저장하지 못했습니다: ${error.message}`);
      }
    }
    this.remember(path, blob);
    return path;
  }

  private async download(path: string, signal?: AbortSignal): Promise<Blob> {
    signal?.throwIfAborted();
    const known = this.blobs.get(path);
    if (known) return known;
    const { data, error } = await withTimeout(this.client.storage.from(PHOTO_BUCKET).download(path, {}, { signal }),
      PHOTO_REQUEST_TIMEOUT_MS, PHOTO_TIMEOUT_MESSAGE);
    if (error || !data) throw new Error(`사진을 불러오지 못했습니다: ${error?.message ?? path}`);
    this.remember(path, data);
    return data;
  }

  async serialize(data: AppData): Promise<CloudSnapshot> {
    if (data.photosPending) throw new Error("사진을 불러오는 중이거나 연결이 끊겼습니다. 다시 불러온 뒤 저장해 주세요.");
    const photos = await mapImages(data.photos, async ({ imageBlob, thumbnailBlob, ...photo }) => ({
      ...photo, imageBlobDataUrl: "", thumbnailBlobDataUrl: "",
      imagePath: (await this.upload(imageBlob))!, thumbnailPath: (await this.upload(thumbnailBlob))!
    }));
    const backgroundImages = await mapImages(data.backgroundImages, async ({ imageBlob, thumbnailBlob, ...image }) => ({
      ...image, imageBlobDataUrl: null, thumbnailBlobDataUrl: null,
      imagePath: await this.upload(imageBlob), thumbnailPath: await this.upload(thumbnailBlob)
    }));
    const serializePlantImage = async <T extends { imageDataUrl: string }>(image: T) => {
      if (!image.imageDataUrl) return { ...image };
      let path = this.plantPaths.get(image.imageDataUrl);
      if (!path) {
        const blob = dataUrlToBlob(image.imageDataUrl);
        if (!blob) throw new Error("식물 사진 형식이 올바르지 않습니다.");
        path = (await this.upload(blob))!;
        this.plantPaths.set(image.imageDataUrl, path);
      }
      return { ...image, imageDataUrl: "", imagePath: path };
    };
    const plants = await mapImages(data.plants, async ({ additionalImages, ...plant }) => {
      const primary = await serializePlantImage(plant);
      return { ...primary, ...(additionalImages ? { additionalImages: await mapImages(additionalImages, serializePlantImage) } : {}) };
    });
    return { ...data, photos, backgroundImages, plants, _cloudStorageVersion: 3 };
  }

  async deserialize(snapshot: CloudSnapshot, signal?: AbortSignal): Promise<AppData> {
    const { _cloudStorageVersion: _version, ...data } = snapshot;
    const downloads = new Map<string, Promise<Blob>>();
    const download = (path: string) => {
      const pending = downloads.get(path);
      if (pending) return pending;
      const request = this.download(path, signal);
      downloads.set(path, request);
      return request;
    };
    const photos = await mapImages(data.photos, async ({ imageBlobDataUrl, thumbnailBlobDataUrl, imagePath, thumbnailPath, ...photo }) => ({
      ...photo,
      imageBlob: imagePath ? await download(imagePath) : dataUrlToBlob(imageBlobDataUrl) ?? new Blob(),
      thumbnailBlob: thumbnailPath ? await download(thumbnailPath) : dataUrlToBlob(thumbnailBlobDataUrl) ?? new Blob()
    }));
    const backgroundImages = await mapImages(data.backgroundImages, async ({ imageBlobDataUrl, thumbnailBlobDataUrl, imagePath, thumbnailPath, ...image }) => ({
      ...image,
      imageBlob: imagePath ? await download(imagePath) : dataUrlToBlob(imageBlobDataUrl),
      thumbnailBlob: thumbnailPath ? await download(thumbnailPath) : dataUrlToBlob(thumbnailBlobDataUrl)
    }));
    const deserializePlantImage = async <T extends { imageDataUrl: string; imagePath?: string }>({ imagePath, ...image }: T) => {
      if (!imagePath) return image;
      const imageDataUrl = (await blobToDataUrl(await download(imagePath)))!;
      this.plantPaths.set(imageDataUrl, imagePath);
      return { ...image, imageDataUrl };
    };
    const plants = await mapImages(data.plants, async ({ additionalImages, ...plant }) => {
      const primary = await deserializePlantImage(plant);
      return { ...primary, ...(additionalImages ? { additionalImages: await mapImages(additionalImages, deserializePlantImage) } : {}) };
    });
    return { ...data, photos, backgroundImages, plants };
  }

  preview(snapshot: CloudSnapshot): AppData {
    const { _cloudStorageVersion: _version, ...data } = snapshot;
    return {
      ...data, photosPending: true,
      photos: data.photos.map(({ imageBlobDataUrl: _image, thumbnailBlobDataUrl: _thumb, imagePath: _path, thumbnailPath: _thumbPath, ...photo }) => ({
        ...photo, imageBlob: new Blob(), thumbnailBlob: new Blob()
      })),
      backgroundImages: data.backgroundImages.map(({ imageBlobDataUrl: _image, thumbnailBlobDataUrl: _thumb, imagePath: _path, thumbnailPath: _thumbPath, ...image }) => ({
        ...image, imageBlob: null, thumbnailBlob: null
      })),
      plants: data.plants.map(({ imagePath: _path, additionalImages: _additional, ...plant }) => ({ ...plant, imageDataUrl: "", additionalImages: [] }))
    };
  }

  async loadWithDeadline(snapshot: CloudSnapshot, cachedData?: AppData, onImagesMissing?: () => void): Promise<AppData> {
    const controller = new AbortController();
    const signal = controller.signal;
    const load = async () => {
      if (cachedData && !cachedData.photosPending && !await this.restoreCachedImages(snapshot, cachedData, signal)) {
        signal.throwIfAborted();
        onImagesMissing?.();
      }
      return this.deserialize(snapshot, signal);
    };
    try {
      return await withTimeout(load(), PHOTO_BATCH_TIMEOUT_MS, PHOTO_TIMEOUT_MESSAGE);
    } finally {
      controller.abort();
    }
  }
}
