import {
  createCanvas,
  renderCanonicalToCanvas,
} from "@clypra-studio/engine";
import type { GeneratedEffect, GeneratedTemplate, MotionFilmstripResult, PreviewFrame, PreviewResult } from "./types.js";
import { asRenderableTemplate } from "./generator.js";
import { previewFontDiagnostics } from "./fontRegistry.js";

type CanvasLike = {
  width: number;
  height: number;
  getContext: (kind: "2d") => any;
  toDataURL?: (type?: string) => string;
  toBuffer?: (type?: string) => Uint8Array;
};

function dataUrlToBytes(dataUrl: string): Uint8Array {
  const encoded = dataUrl.split(",", 2)[1] ?? "";
  const binary = typeof atob === "function" ? atob(encoded) : Buffer.from(encoded, "base64").toString("binary");
  return Uint8Array.from(binary, (character) => character.charCodeAt(0));
}

function canvasPng(canvas: CanvasLike): Uint8Array {
  if (canvas.toBuffer) return new Uint8Array(canvas.toBuffer("image/png"));
  if (canvas.toDataURL) return dataUrlToBytes(canvas.toDataURL("image/png"));
  throw new Error("Canvas implementation cannot export PNG data");
}

function canvasHasPixels(canvas: CanvasLike): boolean {
  const context = canvas.getContext("2d");
  if (!context?.getImageData) return true;
  const pixels = context.getImageData(0, 0, canvas.width, canvas.height).data as Uint8ClampedArray;
  for (let index = 3; index < pixels.length; index += 4) if (pixels[index] !== 0) return true;
  return false;
}

function requestedFontFamilies(input: GeneratedEffect | GeneratedTemplate): { family: string; weight?: number }[] {
  if ("scene" in input) return [{ family: input.scene.text.fontFamily, weight: typeof input.scene.text.fontWeight === "number" ? input.scene.text.fontWeight : undefined }];
  const families: { family: string; weight?: number }[] = [];
  for (const node of input.artifact.document.nodes) {
    if (node.type !== "text") continue;
    if (node.style.fontFamily) families.push({ family: node.style.fontFamily, weight: typeof node.style.fontWeight === "number" ? node.style.fontWeight : undefined });
    for (const span of node.spans ?? []) if (span.fontFamily) families.push({ family: span.fontFamily, weight: typeof span.fontWeight === "number" ? span.fontWeight : typeof node.style.fontWeight === "number" ? node.style.fontWeight : undefined });
  }
  return families;
}

export function renderPreviewFrames(input: GeneratedEffect | GeneratedTemplate, frameTimes?: number[]): PreviewResult {
  const isTemplate = "artifact" in input;
  const width = isTemplate ? input.artifact.document.canvas.width : input.scene.canvas.width;
  const height = isTemplate ? input.artifact.document.canvas.height : input.scene.canvas.height;
  const duration = isTemplate ? input.artifact.timing.duration : input.scene.timeline.duration;
  const frameStep = 1 / (isTemplate ? input.artifact.timing.fps : input.scene.timeline.fps);
  const endInset = isTemplate ? frameStep * 2 : frameStep;
  const times = frameTimes ?? [isTemplate ? frameStep : 0, duration / 2, Math.max(0, duration - endInset)];
  const frames: PreviewFrame[] = [];
  const diagnostics: import("./types.js").GeneratorDiagnostic[] = [];
  diagnostics.push(...previewFontDiagnostics(requestedFontFamilies(input)));
  if (diagnostics.some((item) => item.severity === "error")) return { frames, diagnostics };

  times.forEach((time, index) => {
    const canvas = createCanvas(width, height) as unknown as CanvasLike;
    const context = canvas.getContext("2d");
    if (!context) {
      diagnostics.push({ severity: "error", code: "PREVIEW_CONTEXT", message: "Unable to create a 2D preview context" });
      return;
    }
    try {
      const result = isTemplate
        ? renderCanonicalToCanvas(context, { capability: "text-template", artifact: asRenderableTemplate(input.artifact), context: { environment: "thumbnail", time, width, height } })
        : renderCanonicalToCanvas(context, { capability: "text-effect", source: input.effect, context: { environment: "thumbnail", time, width, height } });
      result.diagnostics.filter((item) => item.level === "error").forEach((item) => diagnostics.push({ severity: "error", code: item.code, message: item.message }));
      if (!canvasHasPixels(canvas)) diagnostics.push({ severity: "error", code: "PREVIEW_BLANK", message: `Preview frame at ${time}s is blank` });
      frames.push({ index, time, png: canvasPng(canvas) });
    } catch (cause) {
      diagnostics.push({ severity: "error", code: "PREVIEW_RENDER", message: cause instanceof Error ? cause.message : String(cause) });
    }
  });
  return { frames, diagnostics };
}

export function motionFilmstripTimes(input: GeneratedTemplate, count = 10): number[] {
  const duration = input.artifact.timing.duration;
  const frameStep = 1 / input.artifact.timing.fps;
  const outroStart = input.artifact.timing.outro?.start ?? Math.max(0, duration - frameStep * 15);
  const requested = Math.max(8, Math.floor(count));
  const candidates = [
    0,
    0.1,
    0.2,
    0.3,
    0.45,
    0.6,
    0.9,
    1.2,
    duration / 2,
    outroStart,
    outroStart + Math.max(0, duration - outroStart) / 2,
    Math.max(0, duration - frameStep),
  ];
  const times = candidates
    .map((time) => Math.max(0, Math.min(duration - frameStep, time)))
    .filter((time) => Number.isFinite(time));
  while (times.length < requested) {
    const index = times.length;
    times.push((duration - frameStep) * index / Math.max(1, requested - 1));
  }
  return [...new Set(times.map((time) => Number(time.toFixed(6))))].sort((left, right) => left - right);
}

export function renderMotionFilmstrip(input: GeneratedTemplate, count = 10): MotionFilmstripResult {
  const times = motionFilmstripTimes(input, count);
  const preview = renderPreviewFrames(input, times);
  // A transparent template can intentionally be blank at the exact first frame
  // before a panel, rule, or text begins, and at the exact final out frame.
  // Keep that evidence in the filmstrip without treating it as a failed render;
  // blank frames inside the motion remain errors.
  const allowedBlankMessages = new Set([`Preview frame at ${times[0]}s is blank`, `Preview frame at ${times[times.length - 1]}s is blank`]);
  preview.diagnostics = preview.diagnostics.filter((diagnostic) => !(diagnostic.code === "PREVIEW_BLANK" && allowedBlankMessages.has(diagnostic.message)));
  const duplicate = renderPreviewFrames(input, times);
  duplicate.diagnostics = duplicate.diagnostics.filter((diagnostic) => !(diagnostic.code === "PREVIEW_BLANK" && allowedBlankMessages.has(diagnostic.message)));
  const duplicateDiagnostics: import("./types.js").GeneratorDiagnostic[] = [];
  let deterministic = preview.frames.length === duplicate.frames.length;
  if (deterministic) {
    preview.frames.forEach((frame, index) => {
      if (!Buffer.from(frame.png).equals(Buffer.from(duplicate.frames[index].png))) {
        deterministic = false;
        duplicateDiagnostics.push({ severity: "error", code: "PREVIEW_NON_DETERMINISTIC", message: `Motion frame at ${frame.time}s changed between identical renders` });
      }
    });
  }
  return { ...preview, deterministic, duplicateDiagnostics, diagnostics: [...preview.diagnostics, ...duplicateDiagnostics] };
}
