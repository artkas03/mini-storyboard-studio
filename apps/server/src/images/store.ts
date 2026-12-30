import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { downloadImage, IMAGE_TYPES } from "./download.ts";

export interface StoredImage {
  bytes: Buffer;
  contentType: string;
}

/** Our own images, one per take: the generator's links may expire. */
export interface ImageStore {
  /**
   * Throws ImageSourceError when `imageUrl` gives no usable image. Leaves no file when it
   * fails or `signal` is aborted before it ends.
   */
  save(takeId: string, imageUrl: string, signal: AbortSignal): Promise<void>;
  read(takeId: string): Promise<StoredImage | null>;
  remove(takeId: string): Promise<void>;
}

export interface FileStoreOptions {
  dir: string;
  fetchImage?: typeof fetch;
}

export function createFileImageStore({ dir, fetchImage = fetch }: FileStoreOptions): ImageStore {
  const fileOf = (takeId: string, extension: string) => path.join(dir, `${takeId}.${extension}`);

  return {
    async save(takeId, imageUrl, signal) {
      const { bytes, contentType } = await downloadImage(imageUrl, signal, fetchImage);

      await mkdir(dir, { recursive: true });
      await writeWhole(fileOf(takeId, IMAGE_TYPES[contentType]!), bytes, signal);
    },

    async read(takeId) {
      for (const [contentType, extension] of Object.entries(IMAGE_TYPES)) {
        const bytes = await readIfExists(fileOf(takeId, extension));
        if (bytes) return { bytes, contentType };
      }

      return null;
    },

    async remove(takeId) {
      for (const extension of Object.values(IMAGE_TYPES)) {
        await rm(fileOf(takeId, extension), { force: true });
      }
    },
  };
}

/** The final name appears only when the file is complete, even if the process dies midway. */
async function writeWhole(file: string, bytes: Buffer, signal: AbortSignal): Promise<void> {
  const unfinished = `${file}.tmp`;

  try {
    await writeFile(unfinished, bytes);
    await rename(unfinished, file);
  } catch (error) {
    await rm(unfinished, { force: true }).catch(() => {});
    throw error;
  }

  if (signal.aborted) {
    await rm(file, { force: true });
    throw signal.reason;
  }
}

async function readIfExists(file: string): Promise<Buffer | null> {
  try {
    return await readFile(file);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw error;
  }
}
