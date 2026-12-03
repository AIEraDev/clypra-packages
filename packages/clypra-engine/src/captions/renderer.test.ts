import { createCanvas } from "@napi-rs/canvas";
import { describe, expect, it } from "vitest";
import { renderCaptionToCanvas } from "./renderer.js";
import type { CaptionCue, CaptionPresetDefinition } from "./types.js";

const cue: CaptionCue = {
  id: "cue-1",
  text: "Hello world",
  startMs: 0,
  endMs: 1000,
  words: [
    { id: "w-1", text: "Hello", startMs: 0, endMs: 500 },
    { id: "w-2", text: "world", startMs: 500, endMs: 1000 },
  ],
};

const preset: CaptionPresetDefinition = {
  id: "animated-test",
  name: "Animated Test",
  fontFamily: "Arial",
  fontWeight: 700,
  fontStyle: "normal",
  fontSize: 42,
  letterSpacing: 0,
  lineHeight: 1.2,
  textAlign: "center",
  verticalAlign: "bottom",
  inactiveColor: "#FFFFFF",
  inactiveOpacity: 0.6,
  activeColor: "#22D3EE",
  activeScale: 1.05,
  activeWordAnim: "pop",
  strokeEnabled: false,
  shadowEnabled: false,
  backgroundEnabled: false,
  animation: { entry: "fade", entryDurationMs: 200, exit: "fade", exitDurationMs: 200 },
};

function alphaCount(canvas: ReturnType<typeof createCanvas>): number {
  const data = canvas.getContext("2d").getImageData(0, 0, canvas.width, canvas.height).data;
  let count = 0;
  for (let index = 3; index < data.length; index += 4) if (data[index] > 0) count += 1;
  return count;
}

describe("caption animation renderer", () => {
  it("applies cue entry and exit lifecycle animations deterministically", () => {
    const before = createCanvas(800, 200);
    renderCaptionToCanvas(before.getContext("2d"), {
      cue,
      activeWordIndex: 0,
      preset,
      canvasWidth: 800,
      canvasHeight: 200,
      timeMs: -1,
    });

    const visible = createCanvas(800, 200);
    const visibleResult = renderCaptionToCanvas(visible.getContext("2d"), {
      cue,
      activeWordIndex: 0,
      preset,
      canvasWidth: 800,
      canvasHeight: 200,
      timeMs: 500,
    });

    const after = createCanvas(800, 200);
    renderCaptionToCanvas(after.getContext("2d"), {
      cue,
      activeWordIndex: -1,
      preset,
      canvasWidth: 800,
      canvasHeight: 200,
      timeMs: 1100,
    });

    expect(visibleResult.wordBoxes).toHaveLength(2);
    expect(alphaCount(before)).toBe(0);
    expect(alphaCount(visible)).toBeGreaterThan(0);
    expect(alphaCount(after)).toBeGreaterThan(0);
    expect(alphaCount(after)).toBeLessThan(alphaCount(visible));
  });
});
