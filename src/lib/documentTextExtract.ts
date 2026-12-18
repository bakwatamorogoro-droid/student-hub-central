/**
 * Reading the words out of an uploaded file, for the AI check.
 *
 * The check judges prose, so it needs the text rather than the file: a PDF is
 * drawn page by page with the same `pdfjs` build the preview uses, and a Word
 * file goes through `mammoth` the way the preview does. A scan with no text
 * layer yields nothing, and the caller says so instead of sending an empty
 * document to the model.
 */

import { documentTextOf } from "./documentText";
import { MAX_AI_TEXT_CHARS } from "./aiDetection";

/** Twice what the model is shown: enough to judge, cheap to hold. */
const MAX_EXTRACT_CHARS = MAX_AI_TEXT_CHARS * 2;

type PdfTextItem = { str?: string };
type PdfTextPage = { getTextContent: () => Promise<{ items: PdfTextItem[] }> };
type PdfDoc = {
  numPages: number;
  getPage: (n: number) => Promise<PdfTextPage>;
  destroy?: () => Promise<void>;
};

export async function extractDocumentText(file: File): Promise<string> {
  const name = String(file.name ?? "").toLowerCase();
  if (name.endsWith(".pdf")) return pdfText(file);
  if (name.endsWith(".doc") || name.endsWith(".docx")) return wordText(file);
  return "";
}

async function wordText(file: File): Promise<string> {
  const buffer = await file.arrayBuffer();
  const head = new Uint8Array(buffer, 0, Math.min(4, buffer.byteLength));
  // Only a ZIP is a `.docx`; an old binary `.doc` has no readable XML inside.
  if (head[0] !== 0x50 || head[1] !== 0x4b) return "";
  const mammoth = await import("mammoth");
  const result = await mammoth.convertToHtml({ arrayBuffer: buffer });
  return documentTextOf(result.value).slice(0, MAX_EXTRACT_CHARS);
}

async function pdfText(file: File): Promise<string> {
  const buffer = await file.arrayBuffer();
  // The legacy build, for the same reason the viewer uses it: the modern one
  // needs `Promise.withResolvers`, which older phones do not have.
  const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
  const worker = await import("pdfjs-dist/legacy/build/pdf.worker.min.mjs?url");
  pdfjs.GlobalWorkerOptions.workerSrc = worker.default;
  const doc = (await pdfjs.getDocument({ data: new Uint8Array(buffer) })
    .promise) as unknown as PdfDoc;

  try {
    const parts: string[] = [];
    let total = 0;
    for (let page = 1; page <= doc.numPages && total < MAX_EXTRACT_CHARS; page += 1) {
      const content = await doc.getPage(page).then((p) => p.getTextContent());
      const words = content.items.map((item) => String(item.str ?? "").trim()).filter(Boolean);
      const text = words.join(" ");
      parts.push(text);
      total += text.length;
    }
    return parts.join("\n\n").slice(0, MAX_EXTRACT_CHARS);
  } finally {
    await doc.destroy?.().catch(() => undefined);
  }
}
