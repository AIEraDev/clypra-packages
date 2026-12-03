import {
  ANIMATION_PROGRAM_VERSION,
  evaluateAnimationProgram,
  getAnimationPropertyDefault,
} from "../animation/program.js";
import type {
  AnimationKeyframe,
  AnimationProperty,
  AnimationProgram,
  AnimationTrack,
} from "../animation/program.js";
import { assertValidTextTemplateArtifact } from "./validator.js";
import { canonicalTemplateHash } from "./normalize.js";
import { assertCompatibleTextTemplateRenderer } from "./compatibility.js";
import type {
  CompiledTemplateRenderLayer,
  CompiledTextTemplate,
  TemplateContainerNode,
  TemplateControl,
  TemplateControlTarget,
  TemplateNode,
  TemplateRenderContext,
  TemplateTextNode,
  TemplateTextNodeStyle,
  TemplateNodeAnimation,
  TextTemplateArtifact,
} from "./contract.js";
import type { AnimationPreset } from "../types.js";

function clone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

function findNode(nodes: TemplateNode[], id: string): TemplateNode | undefined {
  for (const node of nodes) {
    if (node.id === id) return node;
  }
  return undefined;
}

function setPath(target: any, path: string, value: unknown): void {
  const parts = path.split(".").filter(Boolean);
  if (
    !parts.length ||
    parts.some((part) => part === "__proto__" || part === "constructor" || part === "prototype")
  ) {
    return;
  }
  let cursor = target;
  for (let index = 0; index < parts.length - 1; index += 1) {
    const part = parts[index];
    if (!cursor[part] || typeof cursor[part] !== "object") cursor[part] = {};
    cursor = cursor[part];
  }
  cursor[parts[parts.length - 1]] = value;
}

function transformTargetValue(value: unknown, target: TemplateControlTarget, fallback: unknown): unknown {
  const transform = target.transform;
  if (!transform) return value;
  if (transform.kind === "linear") {
    return typeof value === "number" && Number.isFinite(value)
      ? value * transform.scale + transform.offset
      : value;
  }
  if (transform.kind === "enumMap" && typeof value === "string" && Object.prototype.hasOwnProperty.call(transform.values, value)) {
    return transform.values[value];
  }
  if (transform.kind === "enumMap" && typeof fallback === "string" && Object.prototype.hasOwnProperty.call(transform.values, fallback)) {
    return transform.values[fallback];
  }
  return value;
}

function finite(value: unknown, fallback: number): number {
  return typeof value === "number" && Number.isFinite(value) ? value : fallback;
}

function fallbackTextWidth(text: string, style: TemplateTextNodeStyle): number {
  // Used only when a host cannot provide Canvas/Native font metrics. This is
  // deterministic and intentionally conservative; real renderers provide
  // measureText through runtime after loading the authored font.
  const fontSize = Math.max(1, finite(style.fontSize, 48));
  const letterSpacing = finite(style.letterSpacing, 0);
  return Array.from(text).reduce((total) => total + fontSize * 0.55 + letterSpacing, 0);
}

function measureTextNode(node: TemplateTextNode, runtime: TemplateRenderContext["runtime"]): { width: number; height: number } {
  const style = node.style;
  const lines = String(node.text ?? "").split("\n");
  const measure = runtime?.measureText;
  const widths = lines.map((line) => {
    const measured = measure?.(line, style)?.width;
    return Number.isFinite(measured) ? Math.max(0, measured as number) : fallbackTextWidth(line, style);
  });
  const lineHeight = Math.max(1, finite(style.fontSize, 48) * finite(style.lineHeight, 1.2));
  return {
    width: Math.max(1, ...widths),
    height: Math.max(1, lines.length * lineHeight),
  };
}

function resolveNodeSize(node: TemplateNode, runtime: TemplateRenderContext["runtime"]): { width: number; height: number } {
  if (node.type === "text") {
    const measured = measureTextNode(node, runtime);
    return {
      width: node.width === "auto" ? measured.width : Math.max(1, finite(node.width, measured.width)),
      height: node.height === "auto" ? measured.height : Math.max(1, finite(node.height, measured.height)),
    };
  }
  return {
    width: node.width === "auto" ? 0 : Math.max(1, finite(node.width, 1)),
    height: node.height === "auto" ? 0 : Math.max(1, finite(node.height, 1)),
  };
}

function resolveControls(
  controls: TemplateControl[],
  values: Record<string, unknown> | undefined,
): Record<string, unknown> {
  const resolved: Record<string, unknown> = {};
  for (const control of controls || []) {
    const value =
      values && Object.prototype.hasOwnProperty.call(values, control.id)
        ? values[control.id]
        : control.defaultValue;
    if (control.type === "number") {
      const numeric = Number(value);
      resolved[control.id] = Number.isFinite(numeric)
        ? Math.min(
            control.constraints?.max ?? numeric,
            Math.max(control.constraints?.min ?? numeric, numeric),
          )
        : control.defaultValue;
    } else if (control.type === "boolean") {
      resolved[control.id] = value === true;
    } else if (control.type === "enum" && control.constraints?.options && !control.constraints.options.some((option) => option.value === value)) {
      resolved[control.id] = control.defaultValue;
    } else {
      resolved[control.id] = value;
    }
  }
  return resolved;
}

function mapTime(time: number, artifact: TextTemplateArtifact, clipDuration?: number): number {
  const duration = artifact.timing.duration;
  const targetDuration = clipDuration && clipDuration > 0 ? clipDuration : duration;
  const localTime = Math.max(0, Math.min(time, targetDuration));

  if (
    artifact.timing.durationPolicy === "stretch" &&
    targetDuration !== duration
  ) {
    const introEnd = artifact.timing.intro?.end ?? 0;
    const outroDuration = duration - (artifact.timing.outro?.start ?? duration);
    const outroStartInTarget = targetDuration - outroDuration;

    if (localTime <= introEnd) {
      // Inside intro: 1-to-1 time mapping
      return localTime;
    } else if (localTime >= outroStartInTarget) {
      // Inside outro: mapped to the outro region of authored template
      const outroProgress = outroDuration > 0 ? (localTime - outroStartInTarget) / outroDuration : 1;
      return (artifact.timing.outro?.start ?? duration) + outroProgress * outroDuration;
    } else {
      // Inside flexible middle: map [introEnd, outroStartInTarget] -> [introEnd, outroStart]
      const flexibleTarget = Math.max(0.001, outroStartInTarget - introEnd);
      const flexibleAuthored = Math.max(0, (artifact.timing.outro?.start ?? duration) - introEnd);
      const progress = (localTime - introEnd) / flexibleTarget;
      return introEnd + progress * flexibleAuthored;
    }
  }

  if (artifact.timing.durationPolicy === "loop") {
    const loop = artifact.timing.loop;
    if (loop && loop.end > loop.start && localTime > loop.start) {
      return loop.start + ((localTime - loop.start) % (loop.end - loop.start));
    }
  }

  return Math.max(0, Math.min(localTime, duration));
}

const ANIMATION_PROPERTIES = new Set<AnimationProperty>([
  "x", "y", "z", "scale", "scaleX", "scaleY", "rotation", "rotateX", "rotateY",
  "skewX", "opacity", "blur", "letterSpacing", "reveal", "color", "textColor",
  "fontSize", "fontWeight", "width", "height",
]);

function isAnimationProperty(value: string): value is AnimationProperty {
  return ANIMATION_PROPERTIES.has(value as AnimationProperty);
}

function animationTracks(animation: TemplateNodeAnimation | undefined): AnimationTrack[] {
  const tracks: AnimationTrack[] = [];
  for (const [property, entry] of Object.entries(animation?.propertyKeyframes ?? {})) {
    if (!isAnimationProperty(property) || !entry || !Array.isArray(entry.keyframes)) continue;
    const keyframes: AnimationKeyframe[] = entry.keyframes.flatMap((frame) => {
      if (!frame || typeof frame !== "object") return [];
      const candidate = frame as { time?: unknown; value?: unknown; easing?: AnimationKeyframe["easing"]; bezier?: AnimationKeyframe["bezier"]; spring?: AnimationKeyframe["spring"] };
      if (typeof candidate.value !== "number" && typeof candidate.value !== "string") return [];
      const time = Number(candidate.time);
      if (!Number.isFinite(time)) return [];
      return [{ time, value: candidate.value, easing: candidate.easing, bezier: candidate.bezier, spring: candidate.spring }];
    });
    if (keyframes.length) tracks.push({ property, keyframes });
  }
  return tracks;
}

function animationNumber(
  properties: Partial<Record<AnimationProperty, number | string>>,
  property: AnimationProperty,
  fallback: number,
): number {
  const value = properties[property];
  return typeof value === "number" && Number.isFinite(value) ? value : fallback;
}

function animationString(
  properties: Partial<Record<AnimationProperty, number | string>>,
  property: AnimationProperty,
  fallback: string,
): string {
  const value = properties[property];
  return typeof value === "string" && value ? value : fallback;
}

function computeNodeAnimationState(
  animation: TemplateNodeAnimation | undefined,
  time: number,
  duration: number,
): {
  phase: ReturnType<typeof evaluateAnimationProgram>["phase"];
  phaseProgress: number;
  opacity: number;
  x: number;
  y: number;
  scale: number;
  scaleX: number;
  scaleY: number;
  rotation: number;
  rotateX: number;
  rotateY: number;
  skewX: number;
  blur: number;
  letterSpacing: number;
  typewriterProgress: number;
  fontSize?: number;
  fontWeight?: number | string;
  textColor?: string;
  width?: number;
  height?: number;
  hasXTrack: boolean;
  hasYTrack: boolean;
  hasWidthTrack: boolean;
  hasHeightTrack: boolean;
  hasLetterSpacingTrack: boolean;
} {
  const tracks = animationTracks(animation);
  const program: AnimationProgram = {
    version: ANIMATION_PROGRAM_VERSION,
    duration,
    intro: animation ? { duration: Math.max(0, Number(animation.inDuration) || 0), preset: animation.in as AnimationPreset } : undefined,
    outro: animation ? { duration: Math.max(0, Number(animation.outDuration) || 0), preset: animation.out as AnimationPreset } : undefined,
    tracks,
  };
  const evaluated = evaluateAnimationProgram(program, time);
  const properties = evaluated.properties;
  return {
    phase: evaluated.phase,
    phaseProgress: evaluated.phaseProgress,
    opacity: animationNumber(properties, "opacity", finite(getAnimationPropertyDefault("opacity"), 1)),
    x: animationNumber(properties, "x", finite(getAnimationPropertyDefault("x"), 0)),
    y: animationNumber(properties, "y", finite(getAnimationPropertyDefault("y"), 0)),
    scale: animationNumber(properties, "scale", finite(getAnimationPropertyDefault("scale"), 1)),
    scaleX: animationNumber(properties, "scaleX", finite(getAnimationPropertyDefault("scaleX"), 1)),
    scaleY: animationNumber(properties, "scaleY", finite(getAnimationPropertyDefault("scaleY"), 1)),
    rotation: animationNumber(properties, "rotation", 0),
    rotateX: animationNumber(properties, "rotateX", 0),
    rotateY: animationNumber(properties, "rotateY", 0),
    skewX: animationNumber(properties, "skewX", 0),
    blur: animationNumber(properties, "blur", 0),
    letterSpacing: animationNumber(properties, "letterSpacing", 0),
    typewriterProgress: animationNumber(properties, "reveal", 1),
    fontSize: typeof properties.fontSize === "number" ? properties.fontSize : undefined,
    fontWeight: typeof properties.fontWeight === "number" || typeof properties.fontWeight === "string" ? properties.fontWeight : undefined,
    textColor: animationString(properties, "textColor", ""),
    width: typeof properties.width === "number" ? properties.width : undefined,
    height: typeof properties.height === "number" ? properties.height : undefined,
    hasXTrack: tracks.some((track) => track.property === "x"),
    hasYTrack: tracks.some((track) => track.property === "y"),
    hasWidthTrack: tracks.some((track) => track.property === "width"),
    hasHeightTrack: tracks.some((track) => track.property === "height"),
    hasLetterSpacingTrack: tracks.some((track) => track.property === "letterSpacing"),
  };
}

export function compileTextTemplate(
  artifact: TextTemplateArtifact,
  context: TemplateRenderContext,
): CompiledTextTemplate {
  assertValidTextTemplateArtifact(artifact);
  assertCompatibleTextTemplateRenderer(artifact);
  const resolvedControls = resolveControls(artifact.controls, context.controlValues);
  const document = clone(artifact.document);

  for (const control of artifact.controls || []) {
    const node = findNode(document.nodes, control.target.nodeId);
    if (node) setPath(node, control.target.propertyPath, resolvedControls[control.id]);
    for (const target of control.additionalTargets || []) {
      const additionalNode = findNode(document.nodes, target.nodeId);
      if (additionalNode) {
        setPath(additionalNode, target.propertyPath, transformTargetValue(resolvedControls[control.id], target, control.defaultValue));
      }
    }
  }

  // Also apply direct text, font, and color overrides from context.controlValues
  if (context.controlValues) {
    for (const node of document.nodes || []) {
      if (node.type === "text") {
        const textVal = context.controlValues[`text-${node.id}`];
        if (typeof textVal === "string") {
          node.text = textVal;
        }
        const fontVal = context.controlValues[`font-${node.id}`];
        if (typeof fontVal === "string") {
          node.style = { ...node.style, fontFamily: fontVal };
        }
        const colorVal = context.controlValues[`color-${node.id}`];
        if (typeof colorVal === "string") {
          node.style = { ...node.style, textColor: colorVal };
        }
      }
    }
  }

  const time = mapTime(context.time, artifact, context.clipDuration);

  // Flex layout resolution for container nodes
  const flexPositions = new Map<string, { x: number; y: number; width: number; height: number }>();
  const containers = (document.nodes || []).filter((n): n is TemplateContainerNode => n.type === "container");

  for (const container of containers) {
    const children = (document.nodes || []).filter((n) => n.parentId === container.id && n.visible !== false);
    const layout = container.layout || { type: "flex", direction: "column", gap: 0, alignItems: "start", justifyContent: "start" };
    const direction = layout.direction || "column";
    const gap = layout.gap || 0;
    const padTop = layout.paddingTop || 0;
    const padRight = layout.paddingRight || 0;
    const padBottom = layout.paddingBottom || 0;
    const padLeft = layout.paddingLeft || 0;
    const alignItems = layout.alignItems || "center";

    const containerX = container.x;
    const containerY = container.y;

    if (direction === "column") {
      let totalChildHeight = 0;
      let maxChildWidth = 0;
      const childSizes: { id: string; width: number; height: number }[] = [];

      for (const child of children) {
        const measured = resolveNodeSize(child, context.runtime);
        const cw = measured.width;
        const ch = measured.height;
        childSizes.push({ id: child.id, width: cw, height: ch });
        totalChildHeight += ch;
        maxChildWidth = Math.max(maxChildWidth, cw);
      }
      if (children.length > 1) {
        totalChildHeight += (children.length - 1) * gap;
      }

      const containerW = container.width === "auto" ? maxChildWidth + padLeft + padRight : Number(container.width);
      const containerH = container.height === "auto" ? totalChildHeight + padTop + padBottom : Number(container.height);

      flexPositions.set(container.id, { x: containerX, y: containerY, width: containerW, height: containerH });

      let currentY = containerY + padTop;
      const innerW = Math.max(0, containerW - padLeft - padRight);

      for (const child of childSizes) {
        let childX = containerX + padLeft;
        if (alignItems === "center") {
          childX = containerX + padLeft + (innerW - child.width) / 2;
        } else if (alignItems === "end") {
          childX = containerX + padLeft + (innerW - child.width);
        } else if (alignItems === "stretch") {
          child.width = innerW;
        }

        flexPositions.set(child.id, { x: childX, y: currentY, width: child.width, height: child.height });
        currentY += child.height + gap;
      }
    } else {
      let totalChildWidth = 0;
      let maxChildHeight = 0;
      const childSizes: { id: string; width: number; height: number }[] = [];

      for (const child of children) {
        const measured = resolveNodeSize(child, context.runtime);
        const cw = measured.width;
        const ch = measured.height;
        childSizes.push({ id: child.id, width: cw, height: ch });
        totalChildWidth += cw;
        maxChildHeight = Math.max(maxChildHeight, ch);
      }
      if (children.length > 1) {
        totalChildWidth += (children.length - 1) * gap;
      }

      const containerW = container.width === "auto" ? totalChildWidth + padLeft + padRight : Number(container.width);
      const containerH = container.height === "auto" ? maxChildHeight + padTop + padBottom : Number(container.height);

      flexPositions.set(container.id, { x: containerX, y: containerY, width: containerW, height: containerH });

      let currentX = containerX + padLeft;
      const innerH = Math.max(0, containerH - padTop - padBottom);

      for (const child of childSizes) {
        let childY = containerY + padTop;
        if (alignItems === "center") {
          childY = containerY + padTop + (innerH - child.height) / 2;
        } else if (alignItems === "end") {
          childY = containerY + padTop + (innerH - child.height);
        } else if (alignItems === "stretch") {
          child.height = innerH;
        }

        flexPositions.set(child.id, { x: currentX, y: childY, width: child.width, height: child.height });
        currentX += child.width + gap;
      }
    }
  }

  const layers: CompiledTemplateRenderLayer[] = (document.nodes || []).map((node) => {
    const animState = computeNodeAnimationState(node.animation, time, artifact.timing.duration);
    const fullText = node.type === "text" ? node.text : undefined;
    const visibleText = fullText === undefined
      ? undefined
      : Array.from(fullText).slice(0, Math.floor(fullText.length * animState.typewriterProgress)).join("");
    const flexPos = flexPositions.get(node.id);
    const baseX = flexPos?.x ?? (animState.hasXTrack ? animState.x : Number(node.x));
    const baseY = flexPos?.y ?? (animState.hasYTrack ? animState.y : Number(node.y));
    const measuredSize = node.type === "text" ? measureTextNode(node, context.runtime) : undefined;
    const resolvedWidth = flexPos?.width ?? (node.width === "auto"
      ? measuredSize?.width ?? 1
      : animState.hasWidthTrack ? animState.width ?? Number(node.width) : Number(node.width));
    const resolvedHeight = flexPos?.height ?? (node.height === "auto"
      ? measuredSize?.height ?? 1
      : animState.hasHeightTrack ? animState.height ?? Number(node.height) : Number(node.height));

    const style = node.type === "text"
      ? {
          ...node.style,
          ...(animState.fontSize !== undefined ? { fontSize: animState.fontSize } : {}),
          ...(animState.fontWeight !== undefined ? { fontWeight: animState.fontWeight } : {}),
          ...(animState.textColor ? { textColor: animState.textColor } : {}),
          ...(animState.hasLetterSpacingTrack ? { letterSpacing: animState.letterSpacing } : {}),
        }
      : (node as { style?: Record<string, unknown> }).style;

    // Style-specific opacity is composed by the renderer for shapes, media,
    // containers, and text panels. Keep only the container's node opacity in
    // the compiled layer; otherwise fillOpacity/media opacity is multiplied
    // once here and a second time by the renderer/host.
    const baseOpacity = node.type === "container" ? (node.style?.opacity ?? 1) : 1;

    return {
      id: node.id,
      type: node.type,
      parentId: node.parentId,
      x: baseX + (animState.hasXTrack ? 0 : animState.x),
      y: baseY + (animState.hasYTrack ? 0 : animState.y),
      width: resolvedWidth * animState.scale * animState.scaleX,
      height: resolvedHeight * animState.scale * animState.scaleY,
      rotation: animState.rotation,
      rotateX: animState.rotateX,
      rotateY: animState.rotateY,
      skewX: animState.skewX,
      blur: animState.blur,
      opacity: node.visible === false ? 0 : animState.opacity * baseOpacity,
      visible: node.visible !== false && animState.opacity > 0,
      text: visibleText,
      assetId: node.type === "media" ? node.assetId : undefined,
      mediaUrl: node.type === "media" ? node.src : undefined,
      style,
      content: node.type === "text"
        ? {
            text: node.text,
            backgroundPanel: (node as any).backgroundPanel,
            splitAnimator: (node as any).splitAnimator,
            typewriterProgress: animState.typewriterProgress,
            splitProgress: animState.phase === "in"
              ? animState.phaseProgress
              : animState.phase === "out"
                ? 1 - animState.phaseProgress
                : 1,
          }
        : undefined,
    };
  });

  const capabilities = {
    studio: { status: "exact" as const, unsupportedFeatures: [], warnings: [] },
    editor: { status: "exact" as const, unsupportedFeatures: [], warnings: [] },
    export: { status: "exact" as const, unsupportedFeatures: [], warnings: [] },
  };

  return {
    kind: "text-template",
    templateId: artifact.metadata.id,
    revisionId: artifact.revision.revisionId,
    contentHash: artifact.revision.contentHash || canonicalTemplateHash(artifact),
    width: artifact.document.canvas.width,
    height: artifact.document.canvas.height,
    duration: artifact.timing.duration,
    fps: artifact.timing.fps,
    time,
    evaluatedScene: { nodes: layers, diagnostics: [] },
    resolvedControls,
    layers,
    dependencies: artifact.dependencies,
    capabilities,
    diagnostics: [],
  };
}
