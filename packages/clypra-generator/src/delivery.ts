import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { BundleWriteResult, GeneratedEffect, GeneratedTemplate, PreviewResult } from "./types.js";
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

export async function writeEffectBundle(rootDir: string, generated: GeneratedEffect, preview: PreviewResult): Promise<BundleWriteResult> {
  const id = String(generated.effect.id);
  const directory = join(rootDir, "effects");
  await mkdir(directory, { recursive: true });
  const jsonPath = join(directory, `${id}.json`);
  const pngPath = join(directory, `${id}.png`);
  const thumbnailFrame = middleFrame(preview);
  await writeFile(jsonPath, json({ effect: generated.effect, thumbnailDataUrl: pngDataUrl(thumbnailFrame.png) }));
  await writeFile(pngPath, thumbnailFrame.png);
  const reportPath = join(rootDir, "report.md");
  await writeFile(reportPath, `# Clypra generator report\n\n## Effect: ${id}\n\n${formatDiagnostics(preview.diagnostics) || "PASS: preview rendered"}\n`);
  return { files: [jsonPath, pngPath], reportPath };
}

export async function writeTemplateBundle(rootDir: string, generated: GeneratedTemplate, preview: PreviewResult): Promise<BundleWriteResult> {
  const id = generated.artifact.metadata.id;
  const directory = join(rootDir, "templates");
  await mkdir(directory, { recursive: true });
  const jsonPath = join(directory, `${id}.json`);
  const pngPath = join(directory, `${id}-preview.png`);
  const thumbnailFrame = middleFrame(preview);
  await writeFile(jsonPath, json({ template: generated.artifact, thumbnailDataUrl: pngDataUrl(thumbnailFrame.png) }));
  await writeFile(pngPath, thumbnailFrame.png);
  const reportPath = join(rootDir, "report.md");
  await writeFile(reportPath, `# Clypra generator report\n\n## Template: ${id}\n\n${formatDiagnostics(preview.diagnostics) || "PASS: preview rendered"}\n`);
  return { files: [jsonPath, pngPath], reportPath };
}
