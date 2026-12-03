import {
  applyEasing,
  interpolateValue,
} from "../templates/keyframes.js";
import type {
  AnimationPreset,
  BezierControlPoints,
  SpringParams,
  TemplateEasingFunction,
  TemplateKeyframe,
} from "../types.js";

/** Version of the deterministic animation program wire contract. */
export const ANIMATION_PROGRAM_VERSION = 1 as const;

export type AnimationProgramPhase = "before" | "in" | "hold" | "out" | "loop" | "after";

export type AnimationProperty =
  | "x"
  | "y"
  | "z"
  | "scale"
  | "scaleX"
  | "scaleY"
  | "rotation"
  | "rotateX"
  | "rotateY"
  | "skewX"
  | "opacity"
  | "blur"
  | "letterSpacing"
  | "reveal"
  | "color"
  | "textColor"
  | "fontSize"
  | "fontWeight"
  | "width"
  | "height";

export type AnimationValue = number | string;

export interface AnimationKeyframe<T extends AnimationValue = AnimationValue> extends TemplateKeyframe<T> {
  bezier?: BezierControlPoints;
  spring?: SpringParams;
}

export interface AnimationTrack<T extends AnimationValue = AnimationValue> {
  property: AnimationProperty;
  keyframes: AnimationKeyframe<T>[];
}

export interface AnimationSegment {
  duration: number;
  easing?: TemplateEasingFunction;
  preset?: AnimationPreset;
}

export interface AnimationLoop {
  start: number;
  end: number;
  mode?: "repeat" | "ping-pong";
  preset?: AnimationPreset;
}

export type AnimationStaggerUnit = "character" | "word" | "line";
export type AnimationStaggerDirection = "start-to-end" | "end-to-start" | "center-out" | "edges-in" | "random";

export interface AnimationStagger {
  unit: AnimationStaggerUnit;
  delay: number;
  duration?: number;
  overlap?: number;
  direction?: AnimationStaggerDirection;
  randomSeed?: number;
}

export interface AnimationProgram {
  version: typeof ANIMATION_PROGRAM_VERSION;
  duration: number;
  intro?: AnimationSegment;
  outro?: AnimationSegment;
  loop?: AnimationLoop;
  tracks?: AnimationTrack[];
  stagger?: AnimationStagger;
}

export interface EvaluatedAnimationState {
  phase: AnimationProgramPhase;
  phaseProgress: number;
  properties: Partial<Record<AnimationProperty, AnimationValue>>;
}

const DEFAULT_PROPERTIES: Record<AnimationProperty, AnimationValue> = {
  x: 0,
  y: 0,
  z: 0,
  scale: 1,
  scaleX: 1,
  scaleY: 1,
  rotation: 0,
  rotateX: 0,
  rotateY: 0,
  skewX: 0,
  opacity: 1,
  blur: 0,
  letterSpacing: 0,
  reveal: 1,
  color: "",
  textColor: "",
  fontSize: 0,
  fontWeight: 400,
  width: 0,
  height: 0,
};

function clamp01(value: number): number {
  return Math.max(0, Math.min(1, value));
}

function finite(value: unknown, fallback: number): number {
  return typeof value === "number" && Number.isFinite(value) ? value : fallback;
}

function resolveLoopTime(time: number, loop: AnimationLoop): number {
  const start = finite(loop.start, 0);
  const end = Math.max(start, finite(loop.end, start));
  const length = end - start;
  if (length <= 0 || time <= start) return Math.max(0, time);
  const elapsed = (time - start) % (length * (loop.mode === "ping-pong" ? 2 : 1));
  if (loop.mode === "ping-pong" && elapsed > length) {
    return end - (elapsed - length);
  }
  return start + Math.min(length, elapsed);
}

function phaseAt(program: AnimationProgram, time: number): { phase: AnimationProgramPhase; time: number; progress: number } {
  const duration = Math.max(0, finite(program.duration, 0));
  const introDuration = Math.max(0, finite(program.intro?.duration, 0));
  const outroDuration = Math.max(0, finite(program.outro?.duration, 0));
  const outroStart = Math.max(introDuration, duration - outroDuration);
  const clampedTime = Math.max(0, time);

  if (clampedTime < introDuration && introDuration > 0) {
    return { phase: "in", time: clampedTime, progress: clamp01(clampedTime / introDuration) };
  }
  if (program.loop && clampedTime >= program.loop.start && clampedTime < outroStart && clampedTime < duration) {
    const loopTime = resolveLoopTime(clampedTime, program.loop);
    const loopLength = Math.max(0.000001, program.loop.end - program.loop.start);
    return { phase: "loop", time: loopTime, progress: clamp01((loopTime - program.loop.start) / loopLength) };
  }
  if (clampedTime < outroStart) {
    return { phase: "hold", time: clampedTime, progress: 1 };
  }
  if (clampedTime < duration && outroDuration > 0) {
    return { phase: "out", time: clampedTime, progress: clamp01((clampedTime - outroStart) / outroDuration) };
  }
  return clampedTime <= 0 ? { phase: "before", time: 0, progress: 0 } : { phase: "after", time: duration, progress: 1 };
}

function evaluateTrack<T extends AnimationValue>(keyframes: AnimationKeyframe<T>[], time: number): T | undefined {
  if (!keyframes.length) return undefined;
  const sorted = [...keyframes].sort((a, b) => a.time - b.time);
  if (time <= sorted[0].time) return sorted[0].value;
  if (time >= sorted[sorted.length - 1].time) return sorted[sorted.length - 1].value;

  for (let index = 0; index < sorted.length - 1; index += 1) {
    const left = sorted[index];
    const right = sorted[index + 1];
    if (time < left.time || time > right.time) continue;
    const span = right.time - left.time || 1;
    const local = clamp01((time - left.time) / span);
    const eased = applyEasing(local, right.easing ?? "linear", right.bezier, right.spring);
    return interpolateValue(left.value, right.value, eased);
  }
  return sorted[sorted.length - 1].value;
}

function applyPreset(preset: AnimationPreset, progress: number, phase: AnimationProgramPhase): Partial<Record<AnimationProperty, AnimationValue>> {
  const clamped = clamp01(progress);
  const p = phase === "out" ? 1 - clamped : clamped;
  switch (preset) {
    case "fade":
      return { opacity: p };
    case "slide-up":
      return { opacity: p, y: (1 - p) * 40 };
    case "slide-down":
      return { opacity: p, y: (p - 1) * 40 };
    case "slide-left":
      return { opacity: p, x: (1 - p) * 40 };
    case "slide-right":
      return { opacity: p, x: (p - 1) * 40 };
    case "scale-in":
      return { opacity: p, scale: 0.8 + p * 0.2 };
    case "scale-out":
      return { opacity: p, scale: 1.2 - (1 - p) * 0.2 };
    case "blur-in":
    case "blur-out":
      return { opacity: p, blur: (1 - p) * 15 };
    case "3d-flip":
      return { opacity: p, scale: 0.6 + p * 0.4, rotateY: (1 - p) * -90 };
    case "scale-pop":
      return { opacity: p, scale: p < 0.7 ? (p / 0.7) * 1.15 : 1.15 - ((p - 0.7) / 0.3) * 0.15 };
    case "wave":
      return { opacity: p, y: Math.sin(p * Math.PI) * -15 };
    case "track-in":
      return { opacity: p, blur: (1 - p) * 8, letterSpacing: (1 - p) * 12 };
    case "glitch":
      return { opacity: p > 0.05 ? 1 : 0, x: Math.sin(p * 25) * 6 * (1 - p), skewX: Math.sin(p * 40) * 4 * (1 - p) };
    case "typewriter":
      return { reveal: p };
    case "none":
    default:
      return {};
  }
}

/**
 * Evaluate one deterministic animation program at a given local time.
 * The function is pure: it does not mutate the program or retain clock state.
 */
export function evaluateAnimationProgram(program: AnimationProgram, time: number): EvaluatedAnimationState {
  const safeDuration = Math.max(0, finite(program.duration, 0));
  const phase = phaseAt(program, Math.max(0, time));
  const sampledTime = phase.phase === "loop" ? phase.time : Math.min(safeDuration, phase.time);
  const properties: Partial<Record<AnimationProperty, AnimationValue>> = {};

  const segment = phase.phase === "in"
    ? program.intro
    : phase.phase === "out"
      ? program.outro
      : phase.phase === "loop" && program.loop?.preset
        ? { duration: Math.max(0.001, program.loop.end - program.loop.start), preset: program.loop.preset }
        : undefined;
  if (segment?.preset) Object.assign(properties, applyPreset(segment.preset, phase.progress, phase.phase));

  for (const track of program.tracks ?? []) {
    const value = evaluateTrack(track.keyframes, sampledTime);
    if (value !== undefined) properties[track.property] = value;
  }

  return {
    phase: phase.phase,
    phaseProgress: phase.progress,
    properties,
  };
}

/** Return the renderer defaults for a property without duplicating them in adapters. */
export function getAnimationPropertyDefault(property: AnimationProperty): AnimationValue {
  return DEFAULT_PROPERTIES[property];
}

/**
 * Deterministically maps an item index to a stagger rank.
 * Whitespace and unit filtering belong to the text host, not this math layer.
 */
export function getAnimationStaggerRank(index: number, totalUnits: number, stagger: AnimationStagger): number {
  const safeIndex = Math.max(0, Math.min(Math.max(0, totalUnits - 1), Math.floor(index)));
  const total = Math.max(1, Math.floor(totalUnits));
  switch (stagger.direction ?? "start-to-end") {
    case "end-to-start":
      return total - 1 - safeIndex;
    case "center-out":
      return Math.abs(safeIndex - (total - 1) / 2);
    case "edges-in":
      return (total - 1) / 2 - Math.abs(safeIndex - (total - 1) / 2);
    case "random": {
      let seed = (safeIndex + 1) * (stagger.randomSeed ?? 42) + 0x6d2b79f5;
      seed = Math.imul(seed ^ (seed >>> 15), seed | 1);
      seed ^= seed + Math.imul(seed ^ (seed >>> 7), seed | 61);
      return ((seed ^ (seed >>> 14)) >>> 0) / 4294967296 * total;
    }
    case "start-to-end":
    default:
      return safeIndex;
  }
}

/**
 * Evaluate normalized progress for a staggered unit. The result is stable at
 * exact boundaries and safe for empty/degenerate stagger definitions.
 */
export function evaluateAnimationStaggerProgress(
  progress: number,
  index: number,
  totalUnits: number,
  stagger: AnimationStagger,
): number {
  const total = Math.max(1, Math.floor(totalUnits));
  const rank = getAnimationStaggerRank(index, total, stagger);
  const overlap = clamp01(finite(stagger.overlap, 0));
  const normalizedDelay = Math.max(0, finite(stagger.delay, 0)) * rank * (1 - overlap);
  const duration = Math.max(0.000001, finite(stagger.duration, 1));
  return clamp01((clamp01(progress) - normalizedDelay) / duration);
}

