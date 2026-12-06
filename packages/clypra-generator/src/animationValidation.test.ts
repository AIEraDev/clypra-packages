import { describe, expect, it } from "vitest";
import { findAnimationDuplicates, validateGeneratedAnimation } from "./animationValidation.js";

const validTextAnimation = {
  kind: "text-animation" as const,
  id: "soft-rise-in",
  name: "Soft Rise In",
  category: "in" as const,
  defaultDuration: 0.6,
  minDuration: 0.2,
  maxDuration: 2,
  tracks: [
    { property: "opacity", keyframes: [{ progress: 0, value: 0 }, { progress: 1, value: 1 }] },
  ],
};

describe("animation generator validation", () => {
  it("accepts a valid text animation and rejects unsorted progress", () => {
    expect(validateGeneratedAnimation(validTextAnimation).ok).toBe(true);
    const invalid = {
      ...validTextAnimation,
      tracks: [{ property: "opacity", keyframes: [{ progress: 1, value: 1 }, { progress: 0, value: 0 }] }],
    };
    const result = validateGeneratedAnimation(invalid);
    expect(result.ok).toBe(false);
    expect(result.diagnostics.map((diagnostic) => diagnostic.code)).toContain("ANIMATION_POSITION_ORDER");
  });

  it("validates media frame timing separately from text progress", () => {
    const result = validateGeneratedAnimation({
      kind: "media-animation",
      id: "media-slide-in",
      name: "Media Slide In",
      category: "in",
      durationFrames: 15,
      frameRateNum: 30,
      frameRateDen: 1,
      tracks: [{ property: "positionX", keyframes: [{ frame: 0, value: -100 }, { frame: 15, value: 0 }] }],
    });
    expect(result.ok).toBe(true);
  });

  it("finds duplicate ids and duplicate normalized content across catalogs", () => {
    const diagnostics = findAnimationDuplicates([
      { id: "rise", category: "in", tracks: validTextAnimation.tracks },
      { id: "rise", category: "out", tracks: validTextAnimation.tracks },
      { id: "different-id", category: "in", tracks: validTextAnimation.tracks },
    ]);
    expect(diagnostics.map((diagnostic) => diagnostic.code)).toEqual([
      "ANIMATION_DUPLICATE_ID",
      "ANIMATION_DUPLICATE_CONTENT",
    ]);
  });
});
