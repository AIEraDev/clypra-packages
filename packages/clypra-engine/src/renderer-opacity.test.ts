import { createCanvas } from "@napi-rs/canvas";
import { describe, expect, it } from "vitest";
import { defaultConfig } from "./presets";
import { renderTextEffectCore } from "./renderer";

(globalThis as typeof globalThis & { __clypraCreateCanvas?: typeof createCanvas }).__clypraCreateCanvas = createCanvas;

function renderAlpha(overrides: Record<string, unknown>): { sum: number; max: number } {
  const canvas = createCanvas(800, 200);
  const context = canvas.getContext("2d");
  renderTextEffectCore(context as any, {
    ...defaultConfig,
    text: "TEST",
    fontFamily: "Arial",
    fontSize: 100,
    fillType: "none",
    strokeEnabled: false,
    glowLayers: [],
    shadowEnabled: false,
    panelEnabled: false,
    ...overrides,
  } as any);
  const pixels = context.getImageData(0, 0, 800, 200).data;
  let sum = 0;
  let max = 0;
  for (let index = 3; index < pixels.length; index += 4) {
    sum += pixels[index];
    max = Math.max(max, pixels[index]);
  }
  return { sum, max };
}

describe("text-effect opacity composition", () => {
  it("applies panelOpacity exactly once", () => {
    expect(renderAlpha({ panelEnabled: true, panelColor: "#000000", panelOpacity: 25 }).max).toBe(63);
    expect(renderAlpha({ panelEnabled: true, panelColor: "#000000", panelOpacity: 50 }).max).toBe(127);
    expect(renderAlpha({ panelEnabled: true, panelColor: "#000000", panelOpacity: 100 }).max).toBe(255);
  });

  it("scales glow opacity linearly", () => {
    const half = renderAlpha({
      glowLayers: [{ enabled: true, color: "#000000", blur: 20, opacity: 50, type: "outer" }],
    });
    const full = renderAlpha({
      glowLayers: [{ enabled: true, color: "#000000", blur: 20, opacity: 100, type: "outer" }],
    });
    expect(half.sum / full.sum).toBeGreaterThan(0.45);
    expect(half.sum / full.sum).toBeLessThan(0.55);
  });

  it("applies stroke opacity once", () => {
    const half = renderAlpha({ strokeEnabled: true, strokeColor: "#000000", strokeWidth: 20, strokeOpacity: 50, strokePosition: "outside" });
    const full = renderAlpha({ strokeEnabled: true, strokeColor: "#000000", strokeWidth: 20, strokeOpacity: 100, strokePosition: "outside" });
    expect(half.sum / full.sum).toBeGreaterThan(0.35);
    expect(half.sum / full.sum).toBeLessThan(0.7);
  });

  it("applies drop-shadow opacity to native shadow pixels", () => {
    const quarter = renderAlpha({
      shadowEnabled: true,
      shadowColor: "#000000",
      shadowBlur: 0,
      shadowOffsetX: 30,
      shadowOffsetY: 0,
      shadowOpacity: 25,
      shadowType: "drop",
    });
    const half = renderAlpha({
      shadowEnabled: true,
      shadowColor: "#000000",
      shadowBlur: 0,
      shadowOffsetX: 30,
      shadowOffsetY: 0,
      shadowOpacity: 50,
      shadowType: "drop",
    });
    const full = renderAlpha({
      shadowEnabled: true,
      shadowColor: "#000000",
      shadowBlur: 0,
      shadowOffsetX: 30,
      shadowOffsetY: 0,
      shadowOpacity: 100,
      shadowType: "drop",
    });
    expect(quarter.max).toBe(63);
    expect(half.max).toBe(127);
    expect(full.max).toBe(255);
    expect(half.sum / full.sum).toBeGreaterThan(0.45);
    expect(half.sum / full.sum).toBeLessThan(0.55);
  });
});
