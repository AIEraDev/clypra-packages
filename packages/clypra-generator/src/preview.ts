import {
  createCanvas,
  renderCanonicalToCanvas,
} from "@clypra-studio/engine";
import type { GeneratedEffect, GeneratedTemplate, PreviewFrame, PreviewResult } from "./types.js";
import { asRenderableTemplate } from "./generator.js";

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

export function renderPreviewFrames(input: GeneratedEffect | GeneratedTemplate, frameTimes?: number[]): PreviewResult {
  const isTemplate = "artifact" in input;
  const width = isTemplate ? input.artifact.document.canvas.width : input.scene.canvas.width;
  const height = isTemplate ? input.artifact.document.canvas.height : input.scene.canvas.height;
  const duration = isTemplate ? input.artifact.timing.duration : input.scene.timeline.duration;
  const times = frameTimes ?? [0, duration / 2, Math.max(0, duration - 1 / (isTemplate ? input.artifact.timing.fps : input.scene.timeline.fps))];
  const frames: PreviewFrame[] = [];
  const diagnostics: import("./types.js").GeneratorDiagnostic[] = [];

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
