/**
 * The gate every upload passes through: shrink the picture, check its size,
 * then check what the bucket has already taken this month.
 *
 * `storageUsage()` reads `public.storage_usage()` — a `SECURITY DEFINER`
 * function, because `storage.objects` is not readable by the publishable key.
 * When that function is missing (an older database) the budget check is skipped
 * rather than blocking every upload; the per-file limit still applies.
 */

import { supabase } from "@/integrations/supabase/client";
import { MAX_IMAGE_BYTES, budgetProblem, isImageUpload, sizeProblem } from "./uploadLimits";
import { withTimeout } from "./withTimeout";

/** How long the budget read may take before the check is skipped. */
const USAGE_TIMEOUT_MS = 12_000;

export interface StorageUsage {
  month_bytes: number;
  total_bytes: number;
}

export type PreparedUpload =
  | { ok: true; file: File; compressed: boolean; originalBytes: number; bytes: number }
  | { ok: false; message: string };

/** What the bucket holds this month, or null when the database cannot say. */
export async function storageUsage(): Promise<StorageUsage | null> {
  let payload: unknown;
  try {
    // A slow count must not hold up the upload: the per-file limit is the
    // guarantee, and the budget check is the extra. Ten seconds of silence on a
    // phone is already longer than a student will wait.
    const result = await withTimeout(
      supabase.rpc("storage_usage" as never),
      USAGE_TIMEOUT_MS,
      "storage_usage timed out",
    );
    if (result.error) return null;
    payload = result.data;
  } catch {
    return null;
  }
  const row = (Array.isArray(payload) ? payload[0] : payload) as Record<string, unknown> | null;
  if (!row) return null;
  return {
    month_bytes: Number(row.month_bytes ?? 0),
    total_bytes: Number(row.total_bytes ?? 0),
  };
}

const MAX_EDGE = 1600;

interface Decoded {
  source: CanvasImageSource;
  width: number;
  height: number;
  release: () => void;
}

async function decode(file: File): Promise<Decoded> {
  if (typeof createImageBitmap === "function") {
    const bitmap = await createImageBitmap(file);
    return {
      source: bitmap,
      width: bitmap.width,
      height: bitmap.height,
      release: () => bitmap.close(),
    };
  }
  const url = URL.createObjectURL(file);
  try {
    const image = await new Promise<HTMLImageElement>((resolve, reject) => {
      const element = new Image();
      element.onload = () => resolve(element);
      element.onerror = () => reject(new Error("Picha haisomeki"));
      element.src = url;
    });
    return {
      source: image,
      width: image.naturalWidth,
      height: image.naturalHeight,
      release: () => URL.revokeObjectURL(url),
    };
  } catch (error) {
    URL.revokeObjectURL(url);
    throw error;
  }
}

/**
 * Shrinks a picture until it fits in `maxBytes`, by quality first and by edge
 * length only when quality alone is not enough — a photo that is merely too
 * heavy keeps its resolution; one that is enormous loses pixels, not detail.
 */
export async function compressImage(file: File, maxBytes = MAX_IMAGE_BYTES): Promise<File> {
  if (file.size <= maxBytes) return file;
  if (typeof document === "undefined") throw new Error("Canvas haipatikani");

  const decoded = await decode(file);
  try {
    const longest = Math.max(decoded.width, decoded.height);
    let edge = Math.min(MAX_EDGE, longest);
    for (let round = 0; round < 8; round++) {
      const scale = Math.min(1, edge / longest);
      const width = Math.max(1, Math.round(decoded.width * scale));
      const height = Math.max(1, Math.round(decoded.height * scale));
      const canvas = document.createElement("canvas");
      canvas.width = width;
      canvas.height = height;
      const context = canvas.getContext("2d");
      if (!context) throw new Error("Canvas haipatikani");
      // JPEG has no alpha channel, so a transparent PNG would come out black.
      context.fillStyle = "#ffffff";
      context.fillRect(0, 0, width, height);
      context.drawImage(decoded.source, 0, 0, width, height);

      for (const quality of [0.85, 0.75, 0.65, 0.55]) {
        const blob = await new Promise<Blob | null>((resolve) =>
          canvas.toBlob(resolve, "image/jpeg", quality),
        );
        if (blob && blob.size <= maxBytes) {
          const name = `${file.name.replace(/\.[^.]+$/, "") || "picha"}.jpg`;
          return new File([blob], name, { type: "image/jpeg", lastModified: Date.now() });
        }
      }
      edge = Math.round(edge * 0.75);
    }
    throw new Error("Picha haishuki chini ya kiwango");
  } finally {
    decoded.release();
  }
}

/**
 * Prepares a file for upload: pictures are shrunk, then both the per-file limit
 * and the monthly budget are checked. The returned file is what must be sent.
 */
export async function prepareUpload(
  file: File,
  options: { compress?: boolean } = {},
): Promise<PreparedUpload> {
  let ready = file;
  let compressed = false;
  let undecodable = false;
  if (options.compress !== false && isImageUpload(file)) {
    try {
      ready = await compressImage(file);
      compressed = ready !== file;
    } catch {
      // No canvas, or a format the browser cannot decode (HEIC on Android).
      // The size gate below still decides; the message just says why.
      undecodable = true;
    }
  }

  const tooBig = sizeProblem(ready);
  if (tooBig) {
    if (undecodable) {
      return {
        ok: false,
        message:
          "Picha hii haisomeki kwenye kivinjari hiki — mara nyingi ni HEIC ya iPhone. " +
          "Ibadilishe kuwa JPEG au PNG kisha ujaribu tena.",
      };
    }
    return { ok: false, message: tooBig };
  }

  const usage = await storageUsage();
  if (usage) {
    const overBudget = budgetProblem(usage.month_bytes, ready.size);
    if (overBudget) return { ok: false, message: overBudget };
  }

  return { ok: true, file: ready, compressed, originalBytes: file.size, bytes: ready.size };
}
