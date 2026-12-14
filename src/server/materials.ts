import fs from "node:fs";
import path from "node:path";
import { asc, eq } from "drizzle-orm";
import { mapDir } from "./config";
import { getDb } from "./db/client";
import { materials } from "./db/schema";

/** Minimum non-whitespace characters to treat a PDF as having a real text layer rather than scanned images. */
const MIN_PDF_TEXT_CHARS = 80;
/** Binary PDFs larger than this trigger immediate context compaction loops in `agy` if read raw. */
const MAX_RAW_SCANNED_PDF_BYTES = 4 * 1024 * 1024;

interface ExtractedMeta {
  version: number;
  sourceSize: number;
  pages: number;
  lines: number;
  hasText: boolean;
}

const EXTRACTOR_VERSION = 2;

function extractedPaths(dir: string, relPath: string) {
  const base = path.basename(relPath);
  const stem = base.toLowerCase().endsWith(".pdf") ? base.slice(0, -4) : base;
  const outDir = path.join(dir, "materials", "extracted");
  return {
    base,
    outDir,
    mdAbs: path.join(outDir, `${stem}.md`),
    metaAbs: path.join(outDir, `${stem}.meta.json`),
    mdRel: `materials/extracted/${stem}.md`,
  };
}

/** Strip NUL bytes and non-printable control chars emitted by custom PDF math font encodings. */
function sanitizeExtractedText(s: string): string {
  return s.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, "");
}

/**
 * Extract page-indexed Markdown text from a PDF material and cache it under `materials/extracted/`.
 * Reading lightweight UTF-8 text instead of multi-megabyte binary PDFs avoids `agy` context compaction
 * loops and cuts material inspection time from minutes to under a second.
 */
export async function ensurePdfExtracted(dir: string, relPath: string): Promise<string> {
  const absPath = path.join(/*turbopackIgnore: true*/ dir, relPath);
  let stat: fs.Stats;
  try {
    stat = await fs.promises.stat(/*turbopackIgnore: true*/ absPath);
  } catch {
    return relPath;
  }

  const { base, outDir, mdAbs, metaAbs, mdRel } = extractedPaths(dir, relPath);
  try {
    const rawMeta = await fs.promises.readFile(/*turbopackIgnore: true*/ metaAbs, "utf8");
    const meta = JSON.parse(rawMeta) as ExtractedMeta;
    if (meta.version === EXTRACTOR_VERSION && meta.sourceSize === stat.size) {
      if (meta.hasText && fs.existsSync(/*turbopackIgnore: true*/ mdAbs)) {
        return `${mdRel} (extracted text of "${base}", ${meta.pages} pages, ${meta.lines} lines)`;
      }
      if (!meta.hasText) {
        return stat.size > MAX_RAW_SCANNED_PDF_BYTES
          ? `(unreadable scanned PDF "${base}", ${(stat.size / 1048576).toFixed(1)} MB without text layer — do not attempt to open raw binary file; rely on topic and goal)`
          : relPath;
      }
    }
  } catch {}

  try {
    const { extractText } = await import("unpdf");
    const buf = await fs.promises.readFile(/*turbopackIgnore: true*/ absPath);
    const res = await extractText(new Uint8Array(buf), { mergePages: false });
    const pageTexts = (Array.isArray(res.text) ? res.text : [String(res.text ?? "")]).map(sanitizeExtractedText);
    const totalPages = res.totalPages || pageTexts.length;
    const nonWs = pageTexts.reduce((acc, t) => acc + t.replace(/\s+/g, "").length, 0);

    await fs.promises.mkdir(/*turbopackIgnore: true*/ outDir, { recursive: true });

    if (nonWs < MIN_PDF_TEXT_CHARS) {
      const meta: ExtractedMeta = {
        version: EXTRACTOR_VERSION,
        sourceSize: stat.size,
        pages: totalPages,
        lines: 0,
        hasText: false,
      };
      await fs.promises.writeFile(/*turbopackIgnore: true*/ metaAbs, JSON.stringify(meta), "utf8");
      return stat.size > MAX_RAW_SCANNED_PDF_BYTES
        ? `(unreadable scanned PDF "${base}", ${(stat.size / 1048576).toFixed(1)} MB without text layer — do not attempt to open raw binary file; rely on topic and goal)`
        : relPath;
    }

    const formatted = pageTexts
      .map((t, i) => {
        const cleaned = t
          .replace(/\r\n/g, "\n")
          .replace(/[ \t]+\n/g, "\n")
          .replace(/\n{3,}/g, "\n\n")
          .trim();
        return cleaned ? `## Page ${i + 1} / ${totalPages}\n${cleaned}` : "";
      })
      .filter(Boolean)
      .join("\n\n");

    const lines = formatted.split("\n").length;
    await fs.promises.writeFile(/*turbopackIgnore: true*/ mdAbs, `${formatted}\n`, "utf8");
    const meta: ExtractedMeta = {
      version: EXTRACTOR_VERSION,
      sourceSize: stat.size,
      pages: totalPages,
      lines,
      hasText: true,
    };
    await fs.promises.writeFile(/*turbopackIgnore: true*/ metaAbs, JSON.stringify(meta), "utf8");
    return `${mdRel} (extracted text of "${base}", ${totalPages} pages, ${lines} lines)`;
  } catch (err) {
    console.error(`[mfm] PDF text extraction failed for ${absPath}:`, err instanceof Error ? err.message : err);
    return relPath;
  }
}

/**
 * Material references presented to the agent for `mapId`.
 * PDFs with extractable text are transparently converted to cached `.md` files so CLI agents never
 * choke on multi-megabyte binary PDF attachments.
 */
export async function prepareMaterialPaths(mapId: string): Promise<string[]> {
  const rows = await getDb()
    .select({ path: materials.path, mime: materials.mime })
    .from(materials)
    .where(eq(materials.mapId, mapId))
    .orderBy(asc(materials.createdAt))
    .all();
  if (rows.length === 0) return [];

  const dir = mapDir(mapId);
  return Promise.all(
    rows.map((r) => {
      const isPdf = r.mime === "application/pdf" || r.path.toLowerCase().endsWith(".pdf");
      return isPdf ? ensurePdfExtracted(dir, r.path) : Promise.resolve(r.path);
    }),
  );
}
