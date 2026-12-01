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
