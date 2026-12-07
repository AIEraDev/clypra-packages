import { createRequire } from "node:module";
import type { GeneratorDiagnostic, ValidationResult } from "./types.js";

const require = createRequire(import.meta.url);
export type ParamBoundSpec =
  | { type: "number"; min: number; max: number }
  | { type: "string"; pattern: string };

const videoEffectManifestSchema = require("../schemas/video-effect-manifest.v1.json") as {
  properties: { renderer: { enum: string[] } };
  "x-rendererParamBounds": Record<string, Record<string, ParamBoundSpec>>;
};

export const VIDEO_EFFECT_PARAM_BOUNDS = videoEffectManifestSchema["x-rendererParamBounds"];

export const NATIVE_TRANSITION_RENDERERS = new Set<string>([
  "cross-dissolve",
  "wipe-left",
  "wipe-right",
  "wipe-up",
  "wipe-down",
  "wipe-diagonal",
  "iris-wipe",
  "zoom-blur",
  "slide-push",
  "glitch",
  "light-leak",
  "whip-pan",
]);

export const NATIVE_VIDEO_EFFECT_RENDERERS = new Set<string>(
  videoEffectManifestSchema.properties.renderer.enum,
);

export const FILTER_GRADING_RANGES: Record<string, [number, number]> = {
  contrast: [0, 3],
  saturation: [0, 3],
  temperature: [-1, 1],
  sepia: [0, 1],
  vignette: [0, 1],
};

export interface FilterPresetInput {
  schemaVersion: 1;
  id: string;
  name: string;
  category: string;
  published?: boolean;
  gradingParams: Record<string, number>;
}

export interface TransitionPresetInput {
  schemaVersion: 1;
  id: string;
  name: string;
  category: string;
  published?: boolean;
  renderer: string;
  duration: number;
  easing?: string;
  params?: Record<string, unknown>;
}

export interface VideoEffectPresetInput {
  schemaVersion: 1;
  id: string;
  name: string;
  category: string;
  published?: boolean;
  renderer: string;
  params: Record<string, unknown>;
}

function validateBase(
  input: { schemaVersion?: number; id?: string; name?: string; category?: string },
  diagnostics: GeneratorDiagnostic[],
) {
  if (input.schemaVersion !== 1) {
    diagnostics.push({
      severity: "error",
      code: "INVALID_SCHEMA_VERSION",
      message: "schemaVersion must be 1",
      path: "schemaVersion",
    });
  }
  if (!input.id || !/^[a-z0-9-]+$/.test(input.id)) {
    diagnostics.push({
      severity: "error",
      code: "INVALID_ID",
      message: "id must be kebab-case alphanumeric",
      path: "id",
    });
  }
  if (!input.name?.trim()) {
    diagnostics.push({
      severity: "error",
      code: "MISSING_NAME",
      message: "name is required",
      path: "name",
    });
  }
  if (!input.category?.trim()) {
    diagnostics.push({
      severity: "error",
      code: "MISSING_CATEGORY",
      message: "category is required",
      path: "category",
    });
  }
}

export function validateFilterPreset(
  input: FilterPresetInput,
): ValidationResult<FilterPresetInput> {
  const diagnostics: GeneratorDiagnostic[] = [];
  validateBase(input, diagnostics);

  for (const [key, val] of Object.entries(input.gradingParams ?? {})) {
    const range = FILTER_GRADING_RANGES[key];
    if (!range) {
      diagnostics.push({
        severity: "error",
        code: "UNKNOWN_GRADING_PARAM",
        message: `Unsupported gradingParam: ${key}`,
        path: `gradingParams.${key}`,
      });
    } else if (typeof val !== "number" || !Number.isFinite(val) || val < range[0] || val > range[1]) {
      diagnostics.push({
        severity: "error",
        code: "GRADING_PARAM_OUT_OF_RANGE",
        message: `${key} must be between ${range[0]} and ${range[1]}`,
        path: `gradingParams.${key}`,
      });
    }
  }

  return {
    ok: diagnostics.every((d) => d.severity !== "error"),
    value: input,
    diagnostics,
  };
}

export function validateTransitionPreset(
  input: TransitionPresetInput,
): ValidationResult<TransitionPresetInput> {
  const diagnostics: GeneratorDiagnostic[] = [];
  validateBase(input, diagnostics);

  if (!NATIVE_TRANSITION_RENDERERS.has(input.renderer)) {
    diagnostics.push({
      severity: "error",
      code: "UNSUPPORTED_TRANSITION_RENDERER",
      message: `Renderer '${input.renderer}' is not in NATIVE_TRANSITION_RENDERERS`,
      path: "renderer",
    });
  }
  if (typeof input.duration !== "number" || input.duration < 0.1 || input.duration > 5.0) {
    diagnostics.push({
      severity: "error",
      code: "INVALID_DURATION",
      message: "duration must be between 0.1 and 5.0 seconds",
      path: "duration",
    });
  }

  return {
    ok: diagnostics.every((d) => d.severity !== "error"),
    value: input,
    diagnostics,
  };
}

export function validateVideoEffectPreset(
  input: VideoEffectPresetInput,
): ValidationResult<VideoEffectPresetInput> {
  const diagnostics: GeneratorDiagnostic[] = [];
  validateBase(input, diagnostics);

  if (!NATIVE_VIDEO_EFFECT_RENDERERS.has(input.renderer)) {
    diagnostics.push({
      severity: "error",
      code: "UNSUPPORTED_EFFECT_RENDERER",
      message: `Renderer '${input.renderer}' is not in NATIVE_VIDEO_EFFECT_RENDERERS`,
      path: "renderer",
    });
  } else {
    const bounds = VIDEO_EFFECT_PARAM_BOUNDS[input.renderer] ?? {};
    for (const [key, val] of Object.entries(input.params ?? {})) {
      const spec = bounds[key];
      if (!spec) {
        diagnostics.push({
          severity: "error",
          code: "UNKNOWN_EFFECT_PARAM",
          message: `Unsupported parameter '${key}' for renderer '${input.renderer}'`,
          path: `params.${key}`,
        });
        continue;
      }
      if (spec.type === "number") {
        if (typeof val !== "number" || !Number.isFinite(val) || val < spec.min || val > spec.max) {
          diagnostics.push({
            severity: "error",
            code: "EFFECT_PARAM_OUT_OF_RANGE",
            message: `${key} must be a finite number between ${spec.min} and ${spec.max}`,
            path: `params.${key}`,
          });
        }
      } else if (spec.type === "string") {
        if (typeof val !== "string" || !new RegExp(spec.pattern).test(val)) {
          diagnostics.push({
            severity: "error",
            code: "EFFECT_PARAM_INVALID_FORMAT",
            message: `${key} must match ${spec.pattern}`,
            path: `params.${key}`,
          });
        }
      }
    }
  }

  return {
    ok: diagnostics.every((d) => d.severity !== "error"),
    value: input,
    diagnostics,
  };
}
