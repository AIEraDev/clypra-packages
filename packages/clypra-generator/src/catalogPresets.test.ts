import { describe, it, expect } from "vitest";
import {
  validateFilterPreset,
  validateTransitionPreset,
  validateVideoEffectPreset,
} from "./catalogPresets.js";

describe("catalogPresets validation", () => {
  it("validates a valid filter preset and rejects out-of-range gradingParams", () => {
    const ok = validateFilterPreset({
      schemaVersion: 1,
      id: "warm-cinematic",
      name: "Warm Cinematic",
      category: "cinematic",
      gradingParams: { contrast: 1.15, saturation: 1.1, temperature: 0.2 },
    });
    expect(ok.ok).toBe(true);

    const bad = validateFilterPreset({
      schemaVersion: 1,
      id: "bad-filter",
      name: "Bad",
      category: "cinematic",
      gradingParams: { contrast: 9.9 },
    });
    expect(bad.ok).toBe(false);
    expect(bad.diagnostics[0].code).toBe("GRADING_PARAM_OUT_OF_RANGE");
  });

  it("validates a native transition preset and rejects unknown renderers", () => {
    const ok = validateTransitionPreset({
      schemaVersion: 1,
      id: "glitch-cut",
      name: "Glitch Cut",
      category: "optical-distortion",
      renderer: "glitch",
      duration: 0.5,
    });
    expect(ok.ok).toBe(true);

    const bad = validateTransitionPreset({
      schemaVersion: 1,
      id: "bad-trans",
      name: "Bad",
      category: "geometric",
      renderer: "nonexistent-shader",
      duration: 0.5,
    });
    expect(bad.ok).toBe(false);
    expect(bad.diagnostics[0].code).toBe("UNSUPPORTED_TRANSITION_RENDERER");
  });

  it("gates video-effect presets to the 4 native renderers", () => {
    const ok = validateVideoEffectPreset({
      schemaVersion: 1,
      id: "soft-vignette",
      name: "Soft Vignette",
      category: "light",
      renderer: "vignette",
      params: { vignette: 0.65 },
    });
    expect(ok.ok).toBe(true);

    const bad = validateVideoEffectPreset({
      schemaVersion: 1,
      id: "bad-vhs",
      name: "VHS",
      category: "retro",
      renderer: "vhs",
      params: {},
    });
    expect(bad.ok).toBe(false);
    expect(bad.diagnostics[0].code).toBe("UNSUPPORTED_EFFECT_RENDERER");

    const outOfRange = validateVideoEffectPreset({
      schemaVersion: 1,
      id: "bad-glitch",
      name: "Bad Glitch",
      category: "distortion",
      renderer: "glitch",
      params: { glitchIntensity: 1e9 },
    });
    expect(outOfRange.ok).toBe(false);
    expect(outOfRange.diagnostics[0].code).toBe("EFFECT_PARAM_OUT_OF_RANGE");
  });
});
