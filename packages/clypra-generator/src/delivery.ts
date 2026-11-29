import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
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
    diagnostics.length ? formatDiagnostics(diagnostics) : "PASS: validation and preview rendered",
    "",
  ].join("\n");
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
  const reportPath = join(rootDir, "report.md");
  await writeFile(reportPath, reportText("Template", id, preview, options));
  return { files: [jsonPath, pngPath, ...previewFiles, reportPath], reportPath };
}
