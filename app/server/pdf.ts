// PDFs are read by the host, never by the agent. The text layer is pulled out once, page by page,
// and kept next to the upload; from then on a PDF is read and quoted like any text submission.
// A scanned PDF has no text layer; it is refused with a clear message instead of being guessed at.
import fs from "node:fs";
import path from "node:path";
import { extractText, getDocumentProxy } from "unpdf";
import { itemPath, pdfTextPath } from "./domain.ts";
import type { Item } from "./store.ts";

export const MAX_PDF_PAGES = 300;

/** Turns PDF bytes into plain text with a marker per page, so evidence can name the page it came from. */
export async function pdfToText(bytes: Uint8Array): Promise<{ text: string; pages: number }> {
  let doc;
  try {
    doc = await getDocumentProxy(bytes);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    throw new Error(/password/i.test(msg) ? "This PDF is password-protected. Remove the password and dump it again." : "This file is not a readable PDF. It may be damaged or cut off.");
  }
  try {
    if (doc.numPages > MAX_PDF_PAGES) throw new Error(`This PDF has ${doc.numPages} pages; at most ${MAX_PDF_PAGES} are read in one go. Split it and dump the parts.`);
    const { text } = await extractText(doc, { mergePages: false });
    const pages = (text as string[]).map((p) => p.replace(/[ \t]+\n/g, "\n").replace(/\n{3,}/g, "\n\n").trim());
    const letters = pages.join("").replace(/\s/g, "").length;
    if (letters < 20 * Math.max(1, Math.min(pages.length, 3)))
      throw new Error("This PDF has no readable text: it is probably a scan. Send a photo of each page instead, or a PDF with selectable text.");
    return { text: pages.map((p, i) => `--- Page ${i + 1} of ${pages.length} ---\n${p}`).join("\n\n"), pages: pages.length };
  } finally {
    await Promise.resolve(doc.cleanup?.()).catch(() => {});
  }
}

/** Extracts the text of a PDF submission once and caches it. Later calls are free. */
export async function prepare(it: Item) {
  const out = pdfTextPath(it);
  if (fs.existsSync(out)) return;
  const { text, pages } = await pdfToText(new Uint8Array(fs.readFileSync(itemPath(it))));
  fs.mkdirSync(path.dirname(out), { recursive: true });
  fs.writeFileSync(out, text);
  it.pages = pages;
}
