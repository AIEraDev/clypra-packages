import { evaluateConfig, evaluateScene } from "../engine/evaluate.js";
import { sceneToConfig, textEffectConfigToScene } from "../engine/migrate.js";
import { CANONICAL_RENDERER_VERSION } from "../contracts.js";
import { createCanvas, releaseCanvas } from "../platform.js";
import { evaluateAnimationProgram } from "../animation/program.js";
import type { AnimationPreset } from "../types.js";
import type { TextEffectConfig } from "../types.js";
import type { TextEffectRenderInput, CanonicalRenderResult } from "./types.js";

type CanvasLike = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;

function isScene(value: unknown): value is import("../engine/schema.js").SceneDocument {
  return Boolean(value && typeof value === "object" && Array.isArray((value as any).effectLayers) && (value as any).canvas);
}

function isConfig(value: unknown): value is TextEffectConfig {
  return Boolean(value && typeof value === "object" && typeof (value as any).text === "string" && typeof (value as any).fontFamily === "string");
}

/** Shared effect renderer adapter used by source preview, timeline and export. */
export function renderTextEffectToCanvas(ctx: CanvasLike, input: TextEffectRenderInput): CanonicalRenderResult {
  const source = input.source as any;
  const scene = isScene(source)
    ? source
    : isScene(source?.scene)
      ? source.scene
      : isConfig(source?.config)
        ? textEffectConfigToScene(source.config)
        : isConfig(source)
          ? textEffectConfigToScene(source)
          : null;
  if (!scene) {
    return {
      capability: "text-effect",
      rendererVersion: CANONICAL_RENDERER_VERSION,
      diagnostics: [{ level: "error", code: "effect-source-invalid", message: "Text effect source is not a scene or supported configuration.", capability: "text-effect" }],
      usedDependencies: [],
    };
  }
  const baseConfig = isConfig(source) ? source : sceneToConfig(scene);
  const animation = baseConfig.animation;
  const animationDuration = Math.max(
    0.001,
    input.context.clipDuration ?? baseConfig.clipDuration ?? scene.timeline.duration,
  );

  if (!animation || animation.type === "none") {
    if (isConfig(source)) evaluateConfig(source, input.context.time, ctx);
    else evaluateScene(scene, input.context.time, ctx);
  } else {
    const state = evaluateAnimationProgram({
      version: 1,
      duration: animationDuration,
      intro: { duration: animationDuration, preset: animation.type as AnimationPreset },
    }, input.context.time);
    const reveal = typeof state.properties.reveal === "number" ? Math.max(0, Math.min(1, state.properties.reveal)) : 1;
    const visibleText = animation.type === "typewriter"
      ? Array.from(baseConfig.text).slice(0, Math.floor(Array.from(baseConfig.text).length * reveal)).join("")
      : baseConfig.text;
    const renderScene = visibleText === scene.text.content
      ? scene
      : { ...scene, text: { ...scene.text, content: visibleText } };
    const width = Math.max(1, scene.canvas.width);
    const height = Math.max(1, scene.canvas.height);
    const buffer = createCanvas(width, height);
    const bufferContext = buffer.getContext("2d") as CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D | null;
    if (!bufferContext) {
      releaseCanvas(buffer);
      return {
        capability: "text-effect",
        rendererVersion: CANONICAL_RENDERER_VERSION,
        diagnostics: [{ level: "error", code: "effect-animation-context-unavailable", message: "Unable to allocate the animation render surface.", capability: "text-effect" }],
        usedDependencies: [],
      };
    }
    try {
      evaluateScene(renderScene, input.context.time, bufferContext);
      const numberProperty = (key: "x" | "y" | "scale" | "rotateY" | "rotation" | "skewX" | "blur", fallback: number) => {
        const value = state.properties[key];
        return typeof value === "number" && Number.isFinite(value) ? value : fallback;
      };
      const x = numberProperty("x", 0);
      const y = numberProperty("y", 0);
      const scale = numberProperty("scale", 1);
      const rotateYScale = Math.max(0.05, Math.abs(Math.cos((numberProperty("rotateY", 0) * Math.PI) / 180)));
      const rotate = (numberProperty("rotation", 0) * Math.PI) / 180;
      const centerX = width / 2;
      const centerY = height / 2;
      ctx.clearRect(0, 0, width, height);
      ctx.save();
      ctx.globalAlpha *= Math.max(0, Math.min(1, typeof state.properties.opacity === "number" ? state.properties.opacity : 1));
      ctx.translate(centerX + x, centerY + y);
      ctx.rotate(rotate);
      ctx.transform(1, 0, Math.tan((numberProperty("skewX", 0) * Math.PI) / 180), 1, 0, 0);
      ctx.scale(scale * rotateYScale, scale);
      if (numberProperty("blur", 0) > 0) ctx.filter = `blur(${numberProperty("blur", 0)}px)`;
      ctx.drawImage(buffer as unknown as CanvasImageSource, -centerX, -centerY);
      ctx.restore();
    } finally {
      releaseCanvas(buffer);
    }
  }
  return {
    capability: "text-effect",
    revisionId: source?.revisionId,
    contentHash: source?.contentHash,
    rendererVersion: source?.rendererVersion ?? CANONICAL_RENDERER_VERSION,
    diagnostics: [],
    usedDependencies: [],
  };
}
