import type { StoredImage } from "./store.ts";

const MAX_BYTES = 20 * 1024 * 1024;

/**
 * Content types and file extensions. SVG is left out on purpose: it can carry scripts, and we
 * serve these files ourselves.
 */
export const IMAGE_TYPES: Record<string, string> = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
};

/** The source is unreachable or answered with something else than an image. */
export class ImageSourceError extends Error {}

export async function downloadImage(
  imageUrl: string,
  signal: AbortSignal,
  fetchImage: typeof fetch,
): Promise<StoredImage> {
  try {
    const response = await fetchImage(imageUrl, { signal });

    return { contentType: imageTypeOf(response), bytes: await readLimited(response) };
  } catch (cause) {
    throw new ImageSourceError(`No image from ${imageUrl}`, { cause });
  }
}

function imageTypeOf(response: Response): string {
  if (!response.ok) throw new Error(`The image request returned ${response.status}`);

  const contentType = response.headers.get("content-type")?.split(";", 1)[0]?.trim().toLowerCase();
  if (!contentType || !Object.hasOwn(IMAGE_TYPES, contentType)) {
    throw new Error(`Not a supported image type: ${contentType}`);
  }

  return contentType;
}

/** Counts the bytes itself: a content-length header may be missing or wrong. */
async function readLimited(response: Response): Promise<Buffer> {
  const chunks: Uint8Array[] = [];
  let size = 0;

  for await (const chunk of response.body ?? []) {
    size += chunk.byteLength;
    if (size > MAX_BYTES) throw new Error(`The image is larger than ${MAX_BYTES} bytes`);
    chunks.push(chunk);
  }
  if (size === 0) throw new Error("The image is empty");

  return Buffer.concat(chunks);
}
