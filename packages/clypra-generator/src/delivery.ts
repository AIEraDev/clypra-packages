import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { createCanvas, loadImage } from "@napi-rs/canvas";
import type { BundleWriteOptions, BundleWriteResult, GeneratedEffect, GeneratedTemplate, PreviewResult } from "./types.js";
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
  await writeFile(jsonPath, json({ template: generated.artifact, thumbnailDataUrl: pngDataUrl(thumbnailFrame.png) }));
  await writeFile(pngPath, thumbnailFrame.png);
  const previewFiles = await writePreviewFrames(rootDir, preview);
  const filmstripFiles = options.filmstrip ? await writeFilmstrip(rootDir, options.filmstrip) : [];
  const reportPath = join(rootDir, "report.md");
  await writeFile(reportPath, reportText("Template", id, preview, options));
  return { files: [jsonPath, pngPath, ...previewFiles, ...filmstripFiles, reportPath], reportPath };
}
