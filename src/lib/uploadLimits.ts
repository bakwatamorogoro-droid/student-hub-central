/**
 * Budget for everything the app stores in the `exam-media` bucket.
 *
 * The project runs on a free Supabase plan, so the uploads have to fit in a
 * known envelope instead of growing until the bill or the quota arrives:
 * a picture may not exceed 500 KB, a document may not exceed 15 MB, and one
 * calendar month may not add more than 500 MB in total.
 *
 * The size of a picture is enforced twice: the browser shrinks it before the
 * upload (`compressImage`), and the result is measured again here, so a browser
 * without canvas support cannot slip a 4 MB photo past the gate.
 */

import { extensionOf } from "./uploadContentType.ts";

export const MAX_IMAGE_BYTES = 500 * 1024;
export const MAX_DOCUMENT_BYTES = 15 * 1024 * 1024;
export const MONTHLY_BUDGET_BYTES = 500 * 1024 * 1024;

const IMAGE_EXTENSIONS = new Set([
  "png",
  "jpg",
  "jpeg",
  "gif",
  "webp",
  "avif",
  "bmp",
  "heic",
  "heif",
]);

export interface UploadLike {
  name?: string;
  type?: string;
  size: number;
}

/** `image/png` or `photo.JPG` both count; a `.pdf` never does. */
export function isImageUpload(file: UploadLike): boolean {
  if ((file.type ?? "").toLowerCase().startsWith("image/")) return true;
  return IMAGE_EXTENSIONS.has(extensionOf(file.name ?? ""));
}

export function limitFor(file: UploadLike): number {
  return isImageUpload(file) ? MAX_IMAGE_BYTES : MAX_DOCUMENT_BYTES;
}

/** `524288` -> `"512 KB"`; whole numbers only, because a rounded `0.4 MB` hides a limit. */
export function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1).replace(/\.0$/, "")} MB`;
}

/** Why this single file may not be uploaded, or null when it may. */
export function sizeProblem(file: UploadLike): string | null {
  const limit = limitFor(file);
  if (file.size <= limit) return null;
  const what = isImageUpload(file) ? "Picha" : "Faili";
  return `${what} ni kubwa mno (${formatSize(file.size)}). Kiwango ni ${formatSize(limit)}.`;
}

/**
 * Why this upload would break the monthly budget, or null when it fits.
 *
 * `usedBytes` is what the bucket already took this month; a picture that is
 * shrunk before the check arrives here with its final size, so the arithmetic
 * uses the bytes that will actually be written.
 */
export function budgetProblem(usedBytes: number, addBytes: number): string | null {
  if (usedBytes < 0 || addBytes < 0) return null;
  if (usedBytes + addBytes <= MONTHLY_BUDGET_BYTES) return null;
  const left = Math.max(0, MONTHLY_BUDGET_BYTES - usedBytes);
  return `Kiwango cha mwezi kimefikiwa: ${formatSize(usedBytes)} kati ya ${formatSize(
    MONTHLY_BUDGET_BYTES,
  )}. Space iliyobaki ni ${formatSize(left)} — jaribu tena mwezi ujao au futa faili za zamani.`;
}

/**
 * What the conversion did, in the words of the admin who will read it.
 * Returns null when nothing was saved, so the caller can keep its plain
 * "imepakiwa" message instead of printing a pointless "0%".
 */
export function conversionNote(originalBytes: number, finalBytes: number): string | null {
  if (originalBytes <= 0 || finalBytes >= originalBytes) return null;
  const saved = Math.round((1 - finalBytes / originalBytes) * 100);
  return `Picha imepunguzwa: ${formatSize(originalBytes)} → ${formatSize(finalBytes)} (-${saved}%)`;
}
