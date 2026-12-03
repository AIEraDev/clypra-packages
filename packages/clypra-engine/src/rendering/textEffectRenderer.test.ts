import { createCanvas } from "@napi-rs/canvas";
import { describe, expect, it } from "vitest";
import { defaultConfig } from "../presets.js";
import { renderTextEffectToCanvas } from "./textEffectRenderer.js";

function alphaCount(canvas: ReturnType<typeof createCanvas>): number {
  const data = canvas.getContext("2d").getImageData(0, 0, canvas.width, canvas.height).data;
  let count = 0;
  for (let index = 3; index < data.length; index += 4) {
    if (data[index] > 0) count += 1;
  }
  return count;
}

describe("canonical text-effect animation renderer", () => {
  it("uses the shared animation program for typewriter reveal and advanced transforms", () => {
    (globalThis as typeof globalThis & { __clypraCreateCanvas: typeof createCanvas }).__clypraCreateCanvas = createCanvas;
    const config = {
      ...defaultConfig,
      text: "ANIMATED EFFECT",
      canvasWidth: 800,
      canvasHeight: 200,
      animation: { type: "3d-flip" as const },
    };
    const introCanvas = createCanvas(800, 200);
    const introResult = renderTextEffectToCanvas(introCanvas.getContext("2d"), {
      source: { ...config, animation: { type: "typewriter" as const } },
      context: { environment: "preview", time: 0.25, clipDuration: 1 },
    });
    const completeCanvas = createCanvas(800, 200);
    renderTextEffectToCanvas(completeCanvas.getContext("2d"), {
      source: config,
      context: { environment: "preview", time: 1, clipDuration: 1 },
    });

    expect(introResult.capability).toBe("text-effect");
    expect(alphaCount(introCanvas)).toBeGreaterThan(0);
    expect(alphaCount(introCanvas)).toBeLessThan(alphaCount(completeCanvas));
  });
});
