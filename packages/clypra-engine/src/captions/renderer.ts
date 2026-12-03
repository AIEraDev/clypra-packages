/**
 * Caption Canvas Renderer
 *
 * Single source of truth for rendering word-timed animated captions.
 * Consumed identically by:
 * 1. Web Worker (templateRasterizer.worker.ts) for off-thread sub-canvas rasterization
 * 2. Main-thread fallback (nativeTextPreview.ts) when Web Workers are unavailable or during export
 * 3. @clypra-studio/engine in web and browser previews
 */

import type {
  CaptionRenderOptions,
  CaptionRenderResult,
  CaptionPresetDefinition,
} from "./types.js";
import { CaptionEngine } from "./engine.js";
import { evaluateAnimationProgram } from "../animation/program.js";
import type { AnimationPreset } from "../types.js";

function clamp01(value: number): number {
  return Math.max(0, Math.min(1, value));
}

function finite(value: unknown, fallback: number): number {
  return typeof value === "number" && Number.isFinite(value) ? value : fallback;
}

function activeWordPreset(value: CaptionPresetDefinition["activeWordAnim"]): AnimationPreset | undefined {
  switch (value) {
    case "pop": return "scale-pop";
    case "bounce": return "wave";
    case "glow": return "blur-in";
    default: return undefined;
  }
}

export function renderCaptionToCanvas(
  ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D,
  options: CaptionRenderOptions,
): CaptionRenderResult {
  const {
    cue,
    activeWordIndex,
    preset,
    canvasWidth,
    canvasHeight,
    scale = 1.0,
    positionYRatio = 0.85,
  } = options;

  if (!cue.words || cue.words.length === 0) {
    return {
      bounds: { x: 0, y: 0, width: 0, height: 0 },
      wordBoxes: [],
      lines: [],
    };
  }

  // 1. Compute multi-line layout and geometry bounds
  const layout = CaptionEngine.computeLayout(
    ctx,
    cue,
    activeWordIndex,
    preset,
    canvasWidth,
    canvasHeight,
    scale,
    positionYRatio,
  );

  const fontSize = Math.round(preset.fontSize * scale);
  const fontStr = `${preset.fontStyle} ${preset.fontWeight} ${fontSize}px "${preset.fontFamily}", sans-serif`;
  ctx.font = fontStr;
  ctx.textBaseline = "alphabetic";

  const hasPlaybackTime = typeof options.timeMs === "number" && Number.isFinite(options.timeMs);
  const animationProfile = preset.animation;
  const cueDurationMs = Math.max(1, cue.endMs - cue.startMs);
  const cueAnimation = hasPlaybackTime && animationProfile
    ? evaluateAnimationProgram({
        version: 1,
        duration: cueDurationMs / 1000,
        intro: animationProfile.entry
          ? { duration: Math.max(0, finite(animationProfile.entryDurationMs, 180)) / 1000, preset: animationProfile.entry }
          : undefined,
        outro: animationProfile.exit
          ? { duration: Math.max(0, finite(animationProfile.exitDurationMs, 180)) / 1000, preset: animationProfile.exit }
          : undefined,
        loop: animationProfile.loop
          ? {
              start: Math.max(0, finite(animationProfile.entryDurationMs, 180)) / 1000,
              end: Math.max(0.001, cueDurationMs / 1000 - Math.max(0, finite(animationProfile.exitDurationMs, 180)) / 1000),
              mode: animationProfile.loopMode ?? "repeat",
              preset: animationProfile.loop,
            }
          : undefined,
      }, (options.timeMs! - cue.startMs) / 1000)
    : undefined;
  const cueOpacity = cueAnimation && typeof cueAnimation.properties.opacity === "number"
    ? clamp01(cueAnimation.properties.opacity)
    : 1;
  const cueX = cueAnimation && typeof cueAnimation.properties.x === "number" ? cueAnimation.properties.x * scale : 0;
  const cueY = cueAnimation && typeof cueAnimation.properties.y === "number" ? cueAnimation.properties.y * scale : 0;
  const cueScale = cueAnimation && typeof cueAnimation.properties.scale === "number" ? cueAnimation.properties.scale : 1;
  const cueRotateY = cueAnimation && typeof cueAnimation.properties.rotateY === "number" ? cueAnimation.properties.rotateY : 0;
  const cueBlur = cueAnimation && typeof cueAnimation.properties.blur === "number" ? cueAnimation.properties.blur * scale : 0;
  const cueRotation = cueAnimation && typeof cueAnimation.properties.rotation === "number" ? cueAnimation.properties.rotation : 0;
  const cueSkewX = cueAnimation && typeof cueAnimation.properties.skewX === "number" ? cueAnimation.properties.skewX : 0;
  const shouldTransformCue = cueAnimation !== undefined;
  if (shouldTransformCue) {
    const centerX = canvasWidth / 2;
    const centerY = canvasHeight * positionYRatio;
    const rotateYScale = Math.max(0.05, Math.abs(Math.cos((cueRotateY * Math.PI) / 180)));
    ctx.save();
    ctx.globalAlpha *= cueOpacity;
    ctx.translate(centerX + cueX, centerY + cueY);
    ctx.rotate((cueRotation * Math.PI) / 180);
    if (cueSkewX !== 0) ctx.transform(1, 0, Math.tan((cueSkewX * Math.PI) / 180), 1, 0, 0);
    ctx.scale(cueScale * rotateYScale, cueScale);
    if (cueBlur > 0) ctx.filter = `blur(${cueBlur}px)`;
    ctx.translate(-centerX, -centerY);
  }

  // 2. Render background box/pill if enabled
  if (preset.backgroundEnabled && preset.backgroundColor) {
    ctx.save();
    ctx.fillStyle = preset.backgroundColor;
    const padX = (preset.backgroundPaddingX ?? 18) * scale;
    const padY = (preset.backgroundPaddingY ?? 8) * scale;
    const radius = (preset.backgroundBorderRadius ?? 12) * scale;

    for (const line of layout.lines) {
      const bgX = line.x - padX;
      const bgY = line.y - padY / 2;
      const bgW = line.width + padX * 2;
      const bgH = line.height + padY;

      ctx.beginPath();
      if (typeof ctx.roundRect === "function") {
        ctx.roundRect(bgX, bgY, bgW, bgH, radius);
      } else {
        ctx.rect(bgX, bgY, bgW, bgH);
      }
      ctx.fill();
    }
    ctx.restore();
  }

  // 3. Render words
  const activePreset = activeWordPreset(preset.activeWordAnim);
  const activeWordAnimation = hasPlaybackTime && activePreset && activeWordIndex >= 0
    ? evaluateAnimationProgram({
        version: 1,
        duration: Math.max(0.001, (cue.words[activeWordIndex]?.endMs ?? cue.startMs) - (cue.words[activeWordIndex]?.startMs ?? cue.startMs)) / 1000,
        intro: { duration: 0.22, preset: activePreset },
      }, ((options.timeMs! - (cue.words[activeWordIndex]?.startMs ?? options.timeMs!)) / 1000))
    : undefined;
  for (const box of layout.wordBoxes) {
    ctx.save();

    const displayText =
      preset.textTransform === "uppercase"
        ? box.word.text.toUpperCase()
        : preset.textTransform === "lowercase"
          ? box.word.text.toLowerCase()
          : box.word.text;

    const isActive = box.isActive;

    if (isActive && preset.activeBackgroundColor) {
      ctx.save();
      ctx.fillStyle = preset.activeBackgroundColor;
      const padX = (preset.activeBackgroundPaddingX ?? 8) * scale;
      const padY = (preset.activeBackgroundPaddingY ?? 4) * scale;
      const radius = (preset.activeBackgroundBorderRadius ?? 5) * scale;
      const bgX = box.x - padX;
      const bgY = box.y - padY / 2;
      const bgW = box.width + padX * 2;
      const bgH = box.height + padY;
      ctx.beginPath();
      if (typeof ctx.roundRect === "function") ctx.roundRect(bgX, bgY, bgW, bgH, radius);
      else ctx.rect(bgX, bgY, bgW, bgH);
      ctx.fill();
      ctx.restore();
    }

    // Apply active-word scale animation (centered on word)
    if (isActive && (preset.activeScale && preset.activeScale !== 1.0 || activeWordAnimation)) {
      const centerX = box.x + box.width / 2;
      const centerY = box.y + box.height / 2;
      ctx.translate(centerX, centerY);
      const wordScale = activeWordAnimation && typeof activeWordAnimation.properties.scale === "number"
        ? activeWordAnimation.properties.scale
        : 1;
      const wordX = activeWordAnimation && typeof activeWordAnimation.properties.x === "number" ? activeWordAnimation.properties.x * scale : 0;
      const wordY = activeWordAnimation && typeof activeWordAnimation.properties.y === "number" ? activeWordAnimation.properties.y * scale : 0;
      const wordRotation = activeWordAnimation && typeof activeWordAnimation.properties.rotation === "number" ? activeWordAnimation.properties.rotation : 0;
      ctx.translate(wordX, wordY);
      ctx.rotate((wordRotation * Math.PI) / 180);
      ctx.scale((preset.activeScale ?? 1) * wordScale, (preset.activeScale ?? 1) * wordScale);
      ctx.translate(-centerX, -centerY);
    }

    // Configure glow if active and enabled
    if (isActive && preset.glowEnabled && preset.glowColor) {
      ctx.shadowColor = preset.glowColor;
      const animationBlur = activeWordAnimation && typeof activeWordAnimation.properties.blur === "number" ? activeWordAnimation.properties.blur * scale : 0;
      ctx.shadowBlur = (preset.glowBlur ?? 16) * scale + animationBlur;
      ctx.shadowOffsetX = 0;
      ctx.shadowOffsetY = 0;
    } else if (preset.shadowEnabled && preset.shadowColor) {
      ctx.shadowColor = preset.shadowColor;
      ctx.shadowBlur = (preset.shadowBlur ?? 6) * scale;
      ctx.shadowOffsetX = (preset.shadowOffsetX ?? 0) * scale;
      ctx.shadowOffsetY = (preset.shadowOffsetY ?? 2) * scale;
    } else {
      ctx.shadowColor = "transparent";
      ctx.shadowBlur = 0;
      ctx.shadowOffsetX = 0;
      ctx.shadowOffsetY = 0;
    }

    // Configure stroke
    if (preset.strokeEnabled) {
      ctx.lineWidth = ((isActive && preset.activeStrokeWidth) || preset.strokeWidth || 4) * scale;
      ctx.strokeStyle = (isActive && preset.activeStrokeColor) || preset.strokeColor || "#000000";
      ctx.lineJoin = "round";
      ctx.miterLimit = 2;
      ctx.strokeText(displayText, box.x, box.baselineY);
    }

    // Configure fill
    if (isActive) {
      ctx.fillStyle = preset.activeColor;
      ctx.globalAlpha *= 1.0;
    } else {
      ctx.fillStyle = preset.inactiveColor;
      ctx.globalAlpha *= preset.inactiveOpacity;
    }

    ctx.fillText(displayText, box.x, box.baselineY);

    ctx.restore();
  }

  if (shouldTransformCue) ctx.restore();

  return layout;
}
