import { describe, expect, it } from "vitest";
import {
  ANIMATION_PROGRAM_VERSION,
  evaluateAnimationProgram,
  evaluateAnimationStaggerProgress,
  getAnimationPropertyDefault,
  getAnimationStaggerRank,
  type AnimationProgram,
} from "./program.js";

describe("AnimationProgram", () => {
  it("evaluates lifecycle phases without mutating the program", () => {
    const program: AnimationProgram = {
      version: ANIMATION_PROGRAM_VERSION,
      duration: 4,
      intro: { duration: 1 },
      outro: { duration: 1 },
      tracks: [
        {
          property: "opacity",
          keyframes: [
            { time: 0, value: 0 },
            { time: 1, value: 1, easing: "ease-out" },
          ],
        },
      ],
    };

    expect(evaluateAnimationProgram(program, 0)).toMatchObject({ phase: "in", phaseProgress: 0, properties: { opacity: 0 } });
    expect(evaluateAnimationProgram(program, 0.5)).toMatchObject({ phase: "in", properties: { opacity: 0.75 } });
    expect(evaluateAnimationProgram(program, 2)).toMatchObject({ phase: "hold", properties: { opacity: 1 } });
    expect(evaluateAnimationProgram(program, 3.5)).toMatchObject({ phase: "out", properties: { opacity: 1 } });
    expect(evaluateAnimationProgram(program, 5)).toMatchObject({ phase: "after", phaseProgress: 1, properties: { opacity: 1 } });
    expect(program.tracks?.[0].keyframes[0].value).toBe(0);
  });

  it("interpolates colors and supports ping-pong loops deterministically", () => {
    const program: AnimationProgram = {
      version: 1,
      duration: 6,
      loop: { start: 1, end: 3, mode: "ping-pong" },
      tracks: [
        { property: "color", keyframes: [{ time: 1, value: "#000000" }, { time: 3, value: "#ffffff" }] },
      ],
    };

    expect(evaluateAnimationProgram(program, 1.5).properties.color).toBe("#404040");
    expect(evaluateAnimationProgram(program, 2.5).properties.color).toBe("#bfbfbf");
    expect(evaluateAnimationProgram(program, 3.5).properties.color).toBe("#bfbfbf");
  });

  it("produces stable stagger ranks and bounded unit progress", () => {
    const stagger = { unit: "character" as const, delay: 0.1, duration: 0.5, overlap: 0, direction: "start-to-end" as const };
    expect(getAnimationStaggerRank(0, 4, stagger)).toBe(0);
    expect(getAnimationStaggerRank(3, 4, stagger)).toBe(3);
    expect(evaluateAnimationStaggerProgress(0.25, 0, 4, stagger)).toBe(0.5);
    expect(evaluateAnimationStaggerProgress(0.25, 3, 4, stagger)).toBe(0);
    expect(evaluateAnimationStaggerProgress(1, 3, 4, stagger)).toBe(1);
    expect(getAnimationPropertyDefault("opacity")).toBe(1);
    expect(getAnimationPropertyDefault("color")).toBe("");
  });
});
