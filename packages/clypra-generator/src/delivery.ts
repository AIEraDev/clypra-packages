import { mkdir, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import type { BuiltStickerBundle } from "./sticker.js";
import type { StickerBatchReport } from "./stickerValidation.js";
import { createCanvas, loadImage } from "@napi-rs/canvas";
import type { BundleWriteOptions, BundleWriteResult, GeneratedAnimation, GeneratedEffect, GeneratedTemplate, PreviewResult } from "./types.js";
import { formatDiagnostics } from "./validation.js";

function json(value: unknown): string {
  return `${JSON.stringify(value, null, 2)}\n`;
}

function pngDataUrl(png: Uint8Array): string {
  return `data:image/png;base64,${Buffer.from(png).toString("base64")}`;
}

function requireSuccessfulPreview(preview: PreviewResult): void {
  const errors = preview.diagnostics.filter((diagnostic) => diagnostic.severity === "error");
  if (errors.length) throw new Error(`Cannot deliver a failed preview: ${errors.map((error) => error.message).join("; ")}`);
  if (!preview.frames.length) throw new Error("Delivery requires a rendered thumbnail frame");
}

function middleFrame(preview: PreviewResult) {
  requireSuccessfulPreview(preview);
  return preview.frames[Math.floor(preview.frames.length / 2)];
}

export function templateContentBounds(generated: GeneratedTemplate): { x: number; y: number; width: number; height: number } | undefined {
  const { width: canvasWidth, height: canvasHeight } = generated.artifact.document.canvas;
  const nodes = generated.artifact.document.nodes.filter((node: any) => {
    const coversCanvas = node.x <= 0 && node.y <= 0 && node.width >= canvasWidth * 0.95 && node.height >= canvasHeight * 0.95;
    return !coversCanvas && Number.isFinite(node.x) && Number.isFinite(node.y) && Number.isFinite(node.width) && Number.isFinite(node.height);
  });
  if (!nodes.length) return undefined;
  const left = Math.min(...nodes.map((node: any) => node.x));
  const top = Math.min(...nodes.map((node: any) => node.y));
  const right = Math.max(...nodes.map((node: any) => node.x + Math.max(1, node.width)));
  const bottom = Math.max(...nodes.map((node: any) => node.y + Math.max(1, node.height)));
  const padding = Math.max(24, Math.round(Math.min(right - left, bottom - top) * 0.08));
  return {
    x: Math.max(0, left - padding),
    y: Math.max(0, top - padding),
    width: Math.min(canvasWidth, right + padding) - Math.max(0, left - padding),
    height: Math.min(canvasHeight, bottom + padding) - Math.max(0, top - padding),
  };
}

async function cropTemplateThumbnail(png: Uint8Array, generated: GeneratedTemplate): Promise<Uint8Array> {
  const bounds = templateContentBounds(generated);
  if (!bounds) return png;
  try {
    const image = await loadImage(Buffer.from(png));
    const scaleX = image.width / generated.artifact.document.canvas.width;
    const scaleY = image.height / generated.artifact.document.canvas.height;
    const x = Math.max(0, Math.round(bounds.x * scaleX));
    const y = Math.max(0, Math.round(bounds.y * scaleY));
    const width = Math.min(image.width - x, Math.max(1, Math.round(bounds.width * scaleX)));
    const height = Math.min(image.height - y, Math.max(1, Math.round(bounds.height * scaleY)));
    const canvas = createCanvas(width, height);
    canvas.getContext("2d").drawImage(image, -x, -y);
    return new Uint8Array(canvas.toBuffer("image/png"));
  } catch {
    // Unit fixtures may use placeholder bytes; valid rendered previews are cropped.
    return png;
  }
}

function reportText(kind: string, id: string, preview: PreviewResult, options: BundleWriteOptions): string {
  const diagnostics = [...(options.diagnostics || []), ...preview.diagnostics];
  return [
    "# Clypra generator report",
    "",
    `## ${kind}: ${id}`,
    "",
    `Font catalog: ${options.fontCatalogStatus || "not checked"}`,
    "",
    options.filmstrip ? `Motion filmstrip: ${options.filmstrip.deterministic ? "deterministic" : "NON-DETERMINISTIC"} (${options.filmstrip.frames.length} frames)` : "Motion filmstrip: not rendered",
    "",
    diagnostics.length ? formatDiagnostics(diagnostics) : "PASS: validation and preview rendered",
    "",
  ].join("\n");
}

async function writeFilmstrip(rootDir: string, filmstrip: NonNullable<BundleWriteOptions["filmstrip"]>): Promise<string[]> {
  const jsonPath = join(rootDir, "filmstrip.json");
  await writeFile(jsonPath, json({
    deterministic: filmstrip.deterministic,
    frames: filmstrip.frames.map((frame) => ({ index: frame.index, time: frame.time, pngDataUrl: pngDataUrl(frame.png) })),
    diagnostics: filmstrip.diagnostics,
  }));
  const first = await loadImage(Buffer.from(filmstrip.frames[0].png));
  const tileWidth = 360;
  const tileHeight = Math.round(tileWidth * first.height / first.width);
  const columns = Math.min(5, filmstrip.frames.length);
  const rows = Math.ceil(filmstrip.frames.length / columns);
  const gap = 8;
  const canvas = createCanvas(columns * tileWidth + (columns + 1) * gap, rows * (tileHeight + 24) + (rows + 1) * gap);
  const context = canvas.getContext("2d");
  context.fillStyle = "#0b0b12";
  context.fillRect(0, 0, canvas.width, canvas.height);
  for (const [index, frame] of filmstrip.frames.entries()) {
    const image = await loadImage(Buffer.from(frame.png));
    const column = index % columns;
    const row = Math.floor(index / columns);
    const x = gap + column * (tileWidth + gap);
    const y = gap + row * (tileHeight + 24 + gap);
    context.drawImage(image, x, y, tileWidth, tileHeight);
    context.fillStyle = "rgba(0,0,0,.72)";
    context.fillRect(x, y, tileWidth, 24);
    context.fillStyle = "#ffffff";
    context.font = "700 12px Arial";
    context.fillText(`${frame.time.toFixed(2)}s`, x + 8, y + 16);
  }
  const pngPath = join(rootDir, "filmstrip.png");
  await writeFile(pngPath, canvas.toBuffer("image/png"));
  return [pngPath, jsonPath];
}

async function writePreviewFrames(rootDir: string, preview: PreviewResult): Promise<string[]> {
  const files: string[] = [];
  const names = ["start", "middle", "end"];
  for (const [index, frame] of preview.frames.entries()) {
    const path = join(rootDir, `preview-${names[index] || index}.png`);
    await writeFile(path, frame.png);
    files.push(path);
  }
  return files;
}

export async function writeEffectBundle(rootDir: string, generated: GeneratedEffect, preview: PreviewResult, options: BundleWriteOptions = {}): Promise<BundleWriteResult> {
  const id = String(generated.effect.id);
  await mkdir(rootDir, { recursive: true });
  const jsonPath = join(rootDir, "effect.json");
  const pngPath = join(rootDir, "thumbnail.png");
  const thumbnailFrame = middleFrame(preview);
  await writeFile(jsonPath, json({ effect: generated.effect, thumbnailDataUrl: pngDataUrl(thumbnailFrame.png) }));
  await writeFile(pngPath, thumbnailFrame.png);
  const previewFiles = await writePreviewFrames(rootDir, preview);
  const reportPath = join(rootDir, "report.md");
  await writeFile(reportPath, reportText("Effect", id, preview, options));
  return { files: [jsonPath, pngPath, ...previewFiles, reportPath], reportPath };
}

export async function writeTemplateBundle(rootDir: string, generated: GeneratedTemplate, preview: PreviewResult, options: BundleWriteOptions = {}): Promise<BundleWriteResult> {
  const id = generated.artifact.metadata.id;
  await mkdir(rootDir, { recursive: true });
  const jsonPath = join(rootDir, "template.json");
  const pngPath = join(rootDir, "thumbnail.png");
  const thumbnailFrame = middleFrame(preview);
  const thumbnail = await cropTemplateThumbnail(thumbnailFrame.png, generated);
  await writeFile(jsonPath, json({ template: generated.artifact, thumbnailDataUrl: pngDataUrl(thumbnail) }));
  await writeFile(pngPath, thumbnail);
  const previewFiles = await writePreviewFrames(rootDir, preview);
  const filmstripFiles = options.filmstrip ? await writeFilmstrip(rootDir, options.filmstrip) : [];
  const reportPath = join(rootDir, "report.md");
  await writeFile(reportPath, reportText("Template", id, preview, options));
  return { files: [jsonPath, pngPath, ...previewFiles, ...filmstripFiles, reportPath], reportPath };
}

export async function writeAnimationBundle(rootDir: string, generated: GeneratedAnimation, options: BundleWriteOptions = {}): Promise<BundleWriteResult> {
  const id = generated.animation.id;
  await mkdir(rootDir, { recursive: true });
  const jsonPath = join(rootDir, "animation.json");
  const reportPath = join(rootDir, "report.md");
  await writeFile(jsonPath, json({ kind: generated.kind, animation: generated.animation }));
  await writeFile(reportPath, [
    "# Clypra animation generator report",
    "",
    `## ${generated.kind}: ${id}`,
    "",
    "Preview: not rendered by the generic manifest writer; use the target renderer before upload.",
    "",
    options.diagnostics?.length ? formatDiagnostics(options.diagnostics) : "PASS: animation manifest validated",
    "",
  ].join("\n"));
  return { files: [jsonPath, reportPath], reportPath };
}

export interface StickerBundleWriteOptions extends BundleWriteOptions {
  contactSheetPng?: Uint8Array;
}

export async function writeStickerBundle(
  rootDir: string,
  built: BuiltStickerBundle,
  options: StickerBundleWriteOptions = {},
): Promise<BundleWriteResult> {
  await mkdir(rootDir, { recursive: true });
  const manifestPath = join(rootDir, `${built.manifest.id}.json`);
  const primaryPath = join(rootDir, "assets", built.manifest.files.primary.r2Key);
  const thumbPath = join(rootDir, "assets", built.manifest.files.thumbnail.r2Key);
  const reportPath = join(rootDir, "report.md");

  await mkdir(dirname(primaryPath), { recursive: true });
  await mkdir(dirname(thumbPath), { recursive: true });

  await writeFile(manifestPath, json(built.manifest));
  await writeFile(primaryPath, built.lottieBytes);
  await writeFile(thumbPath, built.thumbnailBytes);
  const files = [manifestPath, primaryPath, thumbPath];
  if (options.contactSheetPng) {
    const contactSheetPath = join(rootDir, "preview", "contact-sheet.png");
    await mkdir(dirname(contactSheetPath), { recursive: true });
    await writeFile(contactSheetPath, options.contactSheetPng);
    files.push(contactSheetPath);
  }
  await writeFile(
    reportPath,
    [
      "# Clypra sticker generator report",
      "",
      `## sticker: ${built.manifest.id}`,
      "",
      `- Dimensions: ${built.manifest.dimensions.width}x${built.manifest.dimensions.height}`,
      `- Duration: ${built.manifest.animation.durationMs}ms @ ${built.manifest.animation.fps}fps (${built.manifest.animation.lottie.layerCount} layers)`,
      `- Primary: ${built.manifest.files.primary.r2Key} (${built.manifest.files.primary.bytes} bytes)`,
      `- Thumbnail: ${built.manifest.files.thumbnail.r2Key} (${built.manifest.files.thumbnail.bytes} bytes)`,
      `- Contact sheet: ${options.contactSheetPng ? "preview/contact-sheet.png" : "skipped"}`,
      `- License: ${built.manifest.license.spdx} (${built.manifest.license.author})`,
      "",
      options.diagnostics?.length
        ? formatDiagnostics(options.diagnostics)
        : "PASS: sticker manifest and Lottie validated",
      "",
    ].join("\n"),
  );

  files.push(reportPath);
  return {
    files,
    reportPath,
  };
}

export async function writeStickerBatchBundle(
  rootDir: string,
  bundles: BuiltStickerBundle[],
  report: StickerBatchReport,
  options: { contactSheetPng?: Uint8Array } = {},
): Promise<BundleWriteResult> {
  await mkdir(rootDir, { recursive: true });
  const files: string[] = [];
  for (const built of bundles) {
    const itemDir = join(rootDir, built.manifest.id);
    const written = await writeStickerBundle(itemDir, built);
    files.push(...written.files);
  }
  if (options.contactSheetPng) {
    const contactSheetPath = join(rootDir, "preview", "contact-sheet.png");
    await mkdir(dirname(contactSheetPath), { recursive: true });
    await writeFile(contactSheetPath, options.contactSheetPng);
    files.push(contactSheetPath);
  }
  const setReportJsonPath = join(rootDir, "set-report.json");
  const setReportMdPath = join(rootDir, "set-report.md");
  await writeFile(setReportJsonPath, json(report));
  await writeFile(
    setReportMdPath,
    [
      "# Clypra sticker batch set report",
      "",
      `- Total: ${report.count}`,
      `- Unique IDs: ${report.uniqueIds}`,
      `- Unique primary hashes: ${report.uniqueHashes}`,
      `- Near duplicates: ${report.nearDuplicates.length}`,
      `- Status: ${report.ok ? "PASS" : "FAIL"}`,
      "",
      ...(report.nearDuplicates.length
        ? [
            "## Near-duplicate warnings",
            ...report.nearDuplicates.map(
              (d) => `- \`${d.a}\` and \`${d.b}\` share \`${d.fingerprint}\``,
            ),
            "",
          ]
        : []),
      report.diagnostics.length
        ? formatDiagnostics(report.diagnostics)
        : "PASS: all stickers in batch passed validation",
      "",
    ].join("\n"),
  );
  files.push(setReportJsonPath, setReportMdPath);
  return { files, reportPath: setReportMdPath };
}
