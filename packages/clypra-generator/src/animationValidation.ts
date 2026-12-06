import type {
  AnimationDuplicateCandidate,
  AnimationGenerationInput,
  GeneratedAnimation,
  GeneratorDiagnostic,
  GeneratorValidationOptions,
  ValidationResult,
} from "./types.js";

const SAFE_ID = /^[a-z0-9][a-z0-9._-]{1,127}$/;
const TEXT_CATEGORIES = new Set(["in", "out", "loop"]);
const MEDIA_CATEGORIES = new Set(["in", "out", "combo"]);
const PROPERTIES = new Set([
  "opacity", "scale", "scaleX", "scaleY", "translateX", "translateY",
  "rotation", "skewX", "tracking", "blur", "positionX", "positionY",
]);

export function buildAnimation(input: AnimationGenerationInput): GeneratedAnimation {
  return {
    kind: input.kind,
    animation: {
      ...input,
      tracks: input.tracks.map((track) => ({
        ...track,
        keyframes: track.keyframes.map((keyframe) => ({ ...keyframe })),
      })),
    },
  };
}

function error(code: string, message: string, path?: string): GeneratorDiagnostic {
  return { severity: "error", code, message, path };
}

function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  if (!value || typeof value !== "object") return JSON.stringify(value);
  return `{${Object.entries(value as Record<string, unknown>)
    .filter(([key]) => !["thumbnailUrl", "previewUrl", "previewVideoUrl", "version", "updatedAt"].includes(key))
    .sort(([left], [right]) => left.localeCompare(right))
    .map(([key, child]) => `${JSON.stringify(key)}:${canonical(child)}`)
    .join(",")}}`;
}

function validateTrack(
  track: AnimationGenerationInput["tracks"][number],
  index: number,
  kind: AnimationGenerationInput["kind"],
  diagnostics: GeneratorDiagnostic[],
): void {
  const path = `tracks[${index}]`;
  if (!PROPERTIES.has(track.property)) {
    diagnostics.push(error("ANIMATION_PROPERTY", `Unsupported animation property: ${track.property}`, `${path}.property`));
  }
  if (!Array.isArray(track.keyframes) || track.keyframes.length < 2) {
    diagnostics.push(error("ANIMATION_KEYFRAMES", "Each animation track requires at least two keyframes", `${path}.keyframes`));
    return;
  }

  let previousPosition = -Infinity;
  const seenPositions = new Set<number>();
  track.keyframes.forEach((keyframe, keyframeIndex) => {
    const position = kind === "media-animation" ? keyframe.frame : keyframe.progress;
    const positionPath = `${path}.keyframes[${keyframeIndex}]`;
    if (typeof position !== "number" || !Number.isFinite(position) || position < 0) {
      diagnostics.push(error("ANIMATION_POSITION", "Keyframe position must be a finite non-negative number", positionPath));
    } else {
      if (kind === "text-animation" && position > 1) {
        diagnostics.push(error("ANIMATION_PROGRESS_RANGE", "Text animation progress must be between 0 and 1", `${positionPath}.progress`));
      }
      if (position < previousPosition) {
        diagnostics.push(error("ANIMATION_POSITION_ORDER", "Keyframes must be sorted by position", `${positionPath}.${kind === "media-animation" ? "frame" : "progress"}`));
      }
      if (seenPositions.has(position)) {
        diagnostics.push(error("ANIMATION_DUPLICATE_POSITION", "A track cannot contain duplicate keyframe positions", positionPath));
      }
      previousPosition = position;
      seenPositions.add(position);
    }
    if (typeof keyframe.value !== "number" || !Number.isFinite(keyframe.value)) {
      diagnostics.push(error("ANIMATION_VALUE", "Keyframe value must be finite", `${positionPath}.value`));
    }
  });
}

export function validateGeneratedAnimation(
  animation: AnimationGenerationInput,
  _options: GeneratorValidationOptions = {},
): ValidationResult<GeneratedAnimation> {
  const diagnostics: GeneratorDiagnostic[] = [];
  if (!SAFE_ID.test(animation.id)) diagnostics.push(error("ANIMATION_ID", "Animation id must match ^[a-z0-9][a-z0-9._-]{1,127}$", "id"));
  if (!animation.name.trim()) diagnostics.push(error("ANIMATION_NAME", "Animation name is required", "name"));
  const categories = animation.kind === "text-animation" ? TEXT_CATEGORIES : MEDIA_CATEGORIES;
  if (!categories.has(animation.category)) diagnostics.push(error("ANIMATION_CATEGORY", `Category ${animation.category} is invalid for ${animation.kind}`, "category"));
  if (!Array.isArray(animation.tracks) || animation.tracks.length === 0) diagnostics.push(error("ANIMATION_TRACKS", "Animation requires at least one track", "tracks"));
  const seenProperties = new Set<string>();
  for (const [index, track] of (animation.tracks ?? []).entries()) {
    if (seenProperties.has(track.property)) diagnostics.push(error("ANIMATION_DUPLICATE_TRACK", `Track property ${track.property} is declared more than once`, `tracks[${index}].property`));
    seenProperties.add(track.property);
    validateTrack(track, index, animation.kind, diagnostics);
  }

  if (animation.kind === "text-animation") {
    const min = animation.minDuration ?? 0.1;
    const max = animation.maxDuration ?? 5;
    const duration = animation.defaultDuration ?? 0.6;
    if (![min, max, duration].every(Number.isFinite) || min <= 0 || max < min || duration < min || duration > max) {
      diagnostics.push(error("ANIMATION_DURATION", "Text animation duration must satisfy 0 < min <= default <= max", "defaultDuration"));
    }
  } else if (
    !Number.isInteger(animation.durationFrames) ||
    (animation.durationFrames ?? 0) <= 0 ||
    !Number.isInteger(animation.frameRateNum) ||
    (animation.frameRateNum ?? 0) <= 0 ||
    !Number.isInteger(animation.frameRateDen) ||
    (animation.frameRateDen ?? 0) <= 0
  ) {
    diagnostics.push(error("MEDIA_TIMING", "Media animation requires positive integer durationFrames, frameRateNum and frameRateDen", "durationFrames"));
  }

  return diagnostics.some((diagnostic) => diagnostic.severity === "error")
    ? { ok: false, diagnostics }
    : { ok: true, value: { kind: animation.kind, animation }, diagnostics };
}

export function findAnimationDuplicates(
  candidates: readonly AnimationDuplicateCandidate[],
): GeneratorDiagnostic[] {
  const diagnostics: GeneratorDiagnostic[] = [];
  const ids = new Map<string, string>();
  const definitions = new Map<string, string>();
  for (const candidate of candidates) {
    const location = `${candidate.category}/${candidate.id}`;
    const previousId = ids.get(candidate.id);
    if (previousId && previousId !== location) {
      diagnostics.push(error("ANIMATION_DUPLICATE_ID", `Animation id ${candidate.id} is already used at ${previousId}`, location));
    } else {
      ids.set(candidate.id, location);
    }
    const signature = canonical({ category: candidate.category, tracks: candidate.tracks });
    const previousDefinition = definitions.get(signature);
    if (previousDefinition && previousDefinition !== location) {
      diagnostics.push(error("ANIMATION_DUPLICATE_CONTENT", `Animation content duplicates ${previousDefinition}`, location));
    } else {
      definitions.set(signature, location);
    }
  }
  return diagnostics;
}
