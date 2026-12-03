import {
  formatValidationErrors,
  getAnimatableParamDef,
  validateEffectDefinition,
  validateTextTemplateArtifact,
  type SceneDocument,
  type TextEffectConfig,
  type TextTemplateArtifact,
  type TemplateNode,
} from "@clypra-studio/engine";
import { createCanvas } from "@napi-rs/canvas";
import type {
  EffectGenerationInput,
  GeneratedEffect,
  GeneratedTemplate,
  GeneratorDiagnostic,
  GeneratorValidationOptions,
  FontCatalogEntry,
  TemplateDraftArtifact,
  ValidationResult,
} from "./types.js";
import { resolveEffectConfig } from "./effectConfig.js";
import { registerPreviewFonts } from "./fontRegistry.js";

export const EFFECT_CATEGORIES = [
  "essentials", "neon", "3d", "glitch", "gradient", "outline", "cinematic",
  "retro", "minimal", "grunge", "metallic", "handwritten", "caption",
] as const;

export const TEMPLATE_CATEGORIES = [
  "lower-third", "title-card", "caption", "callout", "social", "countdown",
  "kinetic-type", "cta", "credits", "quotes", "sports", "gaming", "news", "minimal",
] as const;

const SAFE_TEMPLATE_ID = /^[a-z0-9][a-z0-9._-]{1,127}$/;
const SAFE_EFFECT_ID = /^[a-z0-9-]+$/;
const SAFE_ANIMATION_PRESETS = new Set([
  "none", "fade", "slide-up", "slide-down", "slide-left", "slide-right",
  "scale-in", "scale-out", "blur-in", "blur-out", "typewriter", "3d-flip",
  "scale-pop", "track-in", "wave", "glitch",
]);
const UNSAFE_PATH_PARTS = new Set(["__proto__", "constructor", "prototype"]);
const CSS_NAMED_COLORS = new Set("aliceblue antiquewhite aqua aquamarine azure beige bisque black blanchedalmond blue blueviolet brown burlywood cadetblue chartreuse chocolate coral cornflowerblue cornsilk crimson cyan darkblue darkcyan darkgoldenrod darkgray darkgreen darkgrey darkkhaki darkmagenta darkolivegreen darkorange darkorchid darkred darksalmon darkseagreen darkslateblue darkslategray darkslategrey darkturquoise darkviolet deeppink deepskyblue dimgray dimgrey dodgerblue firebrick floralwhite forestgreen fuchsia gainsboro ghostwhite gold goldenrod gray green greenyellow grey honeydew hotpink indianred indigo ivory khaki lavender lavenderblush lawngreen lemonchiffon lightblue lightcoral lightcyan lightgoldenrodyellow lightgray lightgreen lightgrey lightpink lightsalmon lightseagreen lightskyblue lightslategray lightslategrey lightsteelblue lightyellow lime limegreen linen magenta maroon mediumaquamarine mediumblue mediumorchid mediumpurple mediumseagreen mediumslateblue mediumspringgreen mediumturquoise mediumvioletred midnightblue mintcream mistyrose moccasin navajowhite navy oldlace olive olivedrab orange orangered orchid palegoldenrod palegreen paleturquoise palevioletred papayawhip peachpuff peru pink plum powderblue purple rebeccapurple red rosybrown royalblue saddlebrown salmon sandybrown seagreen seashell sienna silver skyblue slateblue slategray slategrey snow springgreen steelblue tan teal thistle tomato turquoise violet wheat white whitesmoke yellow yellowgreen transparent currentcolor none".split(" "));

function error(code: string, message: string, path?: string): GeneratorDiagnostic {
  return { severity: "error", code, message, path };
}

function warning(code: string, message: string, path?: string): GeneratorDiagnostic {
  return { severity: "warning", code, message, path };
}

function isObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value && typeof value === "object");
}

function isColor(value: string): boolean {
  const trimmed = value.trim();
  if (!trimmed) return false;
  if (/^#[\da-f]{3,4}$|^#[\da-f]{6}$|^#[\da-f]{8}$/i.test(trimmed)) return true;
  if (/^(?:rgb|rgba|hsl|hsla|hwb|lab|lch|oklab|oklch|color)\([^()]+\)$/i.test(trimmed)) return true;
  if (/^var\(--[\w-]+\)$/.test(trimmed)) return true;
  return CSS_NAMED_COLORS.has(trimmed.toLowerCase());
}

function checkColorStrings(value: unknown, path: string, diagnostics: GeneratorDiagnostic[]): void {
  if (Array.isArray(value)) {
    value.forEach((item, index) => checkColorStrings(item, `${path}[${index}]`, diagnostics));
    return;
  }
  if (!isObject(value)) return;
  for (const [key, child] of Object.entries(value)) {
    const childPath = path ? `${path}.${key}` : key;
    const lowerKey = key.toLowerCase();
    const isColorKey = lowerKey.includes("color") || ["fill", "stroke", "shadow", "glow", "background", "highlight"].some((token) => lowerKey === token || lowerKey.endsWith(token));
    if (typeof child === "string" && isColorKey) {
      if (!isColor(child)) diagnostics.push(error("COLOR_FORMAT", `Unsupported color format: ${child}`, childPath));
    } else {
      checkColorStrings(child, childPath, diagnostics);
    }
  }
}

function checkUris(value: unknown, path: string, diagnostics: GeneratorDiagnostic[]): void {
  if (Array.isArray(value)) {
    value.forEach((item, index) => checkUris(item, `${path}[${index}]`, diagnostics));
    return;
  }
  if (!isObject(value)) return;
  for (const [key, child] of Object.entries(value)) {
    const childPath = path ? `${path}.${key}` : key;
    if ((key === "src" || key === "uri") && typeof child === "string" && !/^(?:https?:|data:)/i.test(child)) {
      diagnostics.push(error("URI_SCHEME", "src and uri values must use http, https, or data URLs", childPath));
    } else {
      checkUris(child, childPath, diagnostics);
    }
  }
}

function checkTextSpacing(
  text: unknown,
  fontFamily: unknown,
  fontSize: unknown,
  letterSpacing: unknown,
  fontWeight: unknown,
  path: string,
  diagnostics: GeneratorDiagnostic[],
): void {
  if (typeof text !== "string" || !/\s/.test(text) || typeof fontSize !== "number" || !Number.isFinite(fontSize)) return;
  const spacing = typeof letterSpacing === "number" && Number.isFinite(letterSpacing) ? letterSpacing : 0;
  const minimum = fontSize * 0.25;
  if (spacing < -minimum) {
    diagnostics.push(error("LETTER_SPACING_TOO_TIGHT", `letterSpacing ${spacing} is too negative for readable word gaps; use at least ${-minimum.toFixed(2)}px`, `${path}.letterSpacing`));
  }
  if (typeof fontFamily !== "string" || !fontFamily.trim()) return;
  try {
    registerPreviewFonts();
    const context = createCanvas(1, 1).getContext("2d");
    const numericWeight = typeof fontWeight === "number" ? fontWeight : 400;
    context.font = `${numericWeight} ${fontSize}px "${fontFamily}"`;
    const measuredSpace = context.measureText(" ").width;
    if (Number.isFinite(measuredSpace) && measuredSpace + spacing < minimum) {
      diagnostics.push(error("SPACE_GLYPH_WIDTH", `The effective space glyph is ${(measuredSpace + spacing).toFixed(2)}px; it must be at least ${minimum.toFixed(2)}px (0.25em)`, `${path}.letterSpacing`));
    }
  } catch {
    // Font registration and fallback are reported by the dedicated preview
    // and catalog checks; spacing validation remains non-fatal if metrics are
    // unavailable in a non-rendering environment.
  }
}

function editDistance(left: string, right: string): number {
  const previous = Array.from({ length: right.length + 1 }, (_, index) => index);
  for (let row = 1; row <= left.length; row += 1) {
    const current = [row];
    for (let column = 1; column <= right.length; column += 1) {
      current[column] = Math.min(
        current[column - 1] + 1,
        previous[column] + 1,
        previous[column - 1] + (left[row - 1] === right[column - 1] ? 0 : 1),
      );
    }
    for (let column = 0; column <= right.length; column += 1) previous[column] = current[column];
  }
  return previous[right.length];
}

function nearestFont(font: string, catalog: string[]): string | undefined {
  if (!catalog.length) return undefined;
  const normalized = font.trim().toLowerCase();
  return catalog
    .map((candidate) => ({ candidate, distance: editDistance(normalized, candidate.toLowerCase()) }))
    .sort((left, right) => left.distance - right.distance || left.candidate.localeCompare(right.candidate))[0]?.candidate;
}

function normalizeFontCatalog(catalog: Iterable<string | FontCatalogEntry>): Map<string, { family: string; weights?: Set<number> }> {
  const normalized = new Map<string, { family: string; weights?: Set<number> }>();
  for (const entry of catalog) {
    const family = typeof entry === "string" ? entry : entry?.family;
    if (!family?.trim()) continue;
    const weights = typeof entry === "string" || entry.weights === undefined
      ? undefined
      : new Set(Array.from(entry.weights).filter((weight) => Number.isFinite(weight)));
    normalized.set(family.toLowerCase(), { family, weights });
  }
  return normalized;
}

function checkFonts(value: unknown, path: string, options: GeneratorValidationOptions, diagnostics: GeneratorDiagnostic[]): void {
  if (!options.fontCatalog || !isObject(value)) return;
  const catalog = normalizeFontCatalog(options.fontCatalog);
  const catalogNames = [...catalog.values()].map(({ family }) => family);
  for (const [key, child] of Object.entries(value)) {
    const childPath = path ? `${path}.${key}` : key;
    if (key === "fontFamily" && typeof child === "string" && !catalog.has(child.toLowerCase())) {
      const diagnostic = options.strictFontCatalog ? error : warning;
      const nearest = nearestFont(child, catalogNames);
      diagnostics.push(diagnostic(
        "FONT_NOT_IN_CATALOG",
        `Font is not present in the supplied catalog: ${child}${nearest ? `; nearest match: ${nearest}` : ""}`,
        childPath,
      ));
    }
    if (key === "fontWeight" && typeof child === "number") {
      const family = typeof (value as Record<string, unknown>).fontFamily === "string"
        ? (value as Record<string, unknown>).fontFamily as string
        : undefined;
      const entry = family ? catalog.get(family.toLowerCase()) : undefined;
      if (family && entry?.weights && !entry.weights.has(child)) {
        const diagnostic = options.strictFontCatalog ? error : warning;
        diagnostics.push(diagnostic(
          "FONT_WEIGHT_NOT_IN_CATALOG",
          `Font weight ${child} is not available for ${family}; supported weights: ${[...entry.weights].join(", ")}`,
          childPath,
        ));
      }
    }
    checkFonts(child, childPath, options, diagnostics);
  }
}

function getPath(value: unknown, path: string): unknown {
  let current: unknown = value;
  for (const part of path.split(".")) {
    if (!isObject(current) && !Array.isArray(current)) return undefined;
    if (!(part in current)) return undefined;
    current = (current as Record<string, unknown>)[part];
  }
  return current;
}

function hasPath(value: unknown, path: string): boolean {
  if (!path || path.split(".").some((part) => UNSAFE_PATH_PARTS.has(part))) return false;
  let current: unknown = value;
  for (const part of path.split(".")) {
    if (!isObject(current) || !Object.prototype.hasOwnProperty.call(current, part)) return false;
    current = current[part];
  }
  return true;
}

function checkControlValue(control: any, targetValue: unknown, diagnostics: GeneratorDiagnostic[]): void {
  const path = `controls.${control.id}`;
  const value = control.defaultValue;
  const typeMatches =
    (control.type === "text" || control.type === "font" || control.type === "media" || control.type === "enum" && typeof value === "string") && typeof value === "string" ||
    (control.type === "color" && typeof value === "string") ||
    (control.type === "number" && typeof value === "number" && Number.isFinite(value)) ||
    (control.type === "boolean" && typeof value === "boolean") ||
    (value === null && control.type === "media");
  if (!typeMatches) diagnostics.push(error("CONTROL_DEFAULT_TYPE", `Default value does not match control type ${control.type}`, path));
  if (typeof value === "string" && control.constraints?.maxLength !== undefined && value.length > control.constraints.maxLength) {
    diagnostics.push(error("CONTROL_DEFAULT_LENGTH", "Default value exceeds maxLength", path));
  }
  if (typeof value === "number" && control.constraints) {
    if (control.constraints.min !== undefined && value < control.constraints.min) diagnostics.push(error("CONTROL_DEFAULT_RANGE", "Default value is below min", path));
    if (control.constraints.max !== undefined && value > control.constraints.max) diagnostics.push(error("CONTROL_DEFAULT_RANGE", "Default value is above max", path));
  }
  if (control.type === "enum" && Array.isArray(control.constraints?.options) && !control.constraints.options.some((option: any) => option.value === value)) {
    diagnostics.push(error("CONTROL_DEFAULT_OPTION", "Default value is not in the enum options", path));
  }
  if (control.constraints) {
    if (control.constraints.min !== undefined && control.constraints.max !== undefined && control.constraints.min > control.constraints.max) diagnostics.push(error("CONTROL_CONSTRAINTS", "min must not exceed max", path));
    if (control.constraints.step !== undefined && (!Number.isFinite(control.constraints.step) || control.constraints.step <= 0)) diagnostics.push(error("CONTROL_CONSTRAINTS", "step must be positive", path));
    if (Array.isArray(control.constraints.options) && new Set(control.constraints.options.map((option: any) => option.value)).size !== control.constraints.options.length) diagnostics.push(error("CONTROL_CONSTRAINTS", "enum options must be unique", path));
  }
  if (targetValue === undefined) diagnostics.push(error("CONTROL_PATH_VALUE", "Control target has no current value", `${path}.target`));
}

function validateTemplateDependencies(artifact: TemplateDraftArtifact, diagnostics: GeneratorDiagnostic[]): void {
  for (const [index, dependency] of (artifact.dependencies?.textEffects || []).entries()) {
    if (!dependency.effectId || !dependency.revisionId || !dependency.contentHash) {
      diagnostics.push(error("TEXT_EFFECT_DEPENDENCY", "Text-effect dependencies require effectId, revisionId, and contentHash", `dependencies.textEffects[${index}]`));
    }
  }
}

function validateEffectScene(scene: SceneDocument, diagnostics: GeneratorDiagnostic[]): void {
  const glowIds = scene.effectLayers
    .filter((layer) => layer.type === "glow")
    .map((layer) => layer.id);
  const expectedIds = [
    "panel",
    ...glowIds,
    "shadow",
    "extrusion",
    "duplicate-stack",
    "stroke",
    "fill",
    "mask",
    "compositor",
  ];
  if (glowIds.some((id, index) => id !== `glow-${index + 1}`)) {
    diagnostics.push(error("LAYER_ID", "Effect layers must use contiguous glow-1, glow-2, ... IDs when glow layers are present", "scene.effectLayers"));
  }
  const actualIds = scene.effectLayers.map((layer) => layer.id);
  if (actualIds.some((id, index) => id !== expectedIds[index]) || actualIds.length !== expectedIds.length) {
    diagnostics.push(error("LAYER_ORDER", `Effect layers must follow ${expectedIds.join(" -> ")}`, "scene.effectLayers"));
  }

  scene.effectLayers.forEach((layer, index) => {
    if (layer.params.enabled !== layer.enabled) {
      diagnostics.push(error("LAYER_ENABLED_SYNC", "layer.enabled must match params.enabled", `scene.effectLayers[${index}]`));
    }
  });

  const layerById = new Map(scene.effectLayers.map((layer) => [layer.id, layer]));
  scene.timeline.tracks.forEach((track, trackIndex) => {
    const layer = layerById.get(track.layerId);
    if (!layer) {
      diagnostics.push(error("KEYFRAME_LAYER", `Keyframe track targets missing layer ${track.layerId}`, `scene.timeline.tracks[${trackIndex}].layerId`));
      return;
    }
    const definition = getAnimatableParamDef(layer, track.paramPath);
    if (!definition) {
      diagnostics.push(error("KEYFRAME_PARAM", `Parameter ${track.paramPath} is not animatable for layer ${layer.id}`, `scene.timeline.tracks[${trackIndex}].paramPath`));
      return;
    }
    track.keyframes.forEach((keyframe, keyframeIndex) => {
      if (!Number.isFinite(keyframe.time) || keyframe.time < 0 || keyframe.time > scene.timeline.duration) {
        diagnostics.push(error("KEYFRAME_TIME", "Keyframe time must be finite and within the effect duration", `scene.timeline.tracks[${trackIndex}].keyframes[${keyframeIndex}].time`));
      }
      if (keyframe.easing && !["linear", "easeIn", "easeOut", "easeInOut"].includes(keyframe.easing)) {
        diagnostics.push(error("KEYFRAME_EASING", `Unsupported keyframe easing: ${keyframe.easing}`, `scene.timeline.tracks[${trackIndex}].keyframes[${keyframeIndex}].easing`));
      }
      if (!Number.isFinite(keyframe.value)) {
        diagnostics.push(error("KEYFRAME_VALUE", "Keyframe value must be finite", `scene.timeline.tracks[${trackIndex}].keyframes[${keyframeIndex}]`));
        return;
      }
      if ((definition.min !== undefined && keyframe.value < definition.min) || (definition.max !== undefined && keyframe.value > definition.max)) {
        diagnostics.push(error("KEYFRAME_RANGE", `Keyframe value must be within ${definition.min ?? "-∞"}..${definition.max ?? "∞"} for ${track.paramPath}`, `scene.timeline.tracks[${trackIndex}].keyframes[${keyframeIndex}].value`));
      }
    });
  });
}

function validateTemplateAnimation(node: TemplateNode, path: string, diagnostics: GeneratorDiagnostic[]): void {
  const animation = node.animation as any;
  if (animation) for (const slot of ["in", "out"]) {
    if (typeof animation[slot] === "string" && !SAFE_ANIMATION_PRESETS.has(animation[slot])) {
      diagnostics.push(error("ANIMATION_PRESET", `Preset ${animation[slot]} is not accepted by the engine zod enum`, `${path}.animation.${slot}`));
    }
  }

  const split = (node as any).splitAnimator;
  if (split) {
    if (animation?.in && animation.in !== "none") diagnostics.push(error("SPLIT_ANIMATION_IN", "splitAnimator is driven by animation.inDuration; set animation.in to none", `${path}.animation.in`));
    if (!["character", "word", "line"].includes(split.splitBy)) diagnostics.push(error("SPLIT_MODE", "splitAnimator.splitBy must be character, word, or line", `${path}.splitAnimator.splitBy`));
    if (!["start-to-end", "end-to-start", "center-out", "edges-in", "random"].includes(split.direction)) diagnostics.push(error("SPLIT_DIRECTION", "splitAnimator.direction is not supported by the engine", `${path}.splitAnimator.direction`));
    if (split.direction === "random" && !Number.isFinite(split.randomSeed)) diagnostics.push(error("SPLIT_RANDOM_SEED", "Random splitAnimator direction requires a finite randomSeed", `${path}.splitAnimator.randomSeed`));
    if (!Number.isFinite(split.overlap) || split.overlap < 0 || split.overlap > 1) diagnostics.push(error("SPLIT_OVERLAP", "splitAnimator.overlap must be between 0 and 1", `${path}.splitAnimator.overlap`));
    if (!Number.isFinite(split.delayPerUnit) || split.delayPerUnit < 0) diagnostics.push(error("SPLIT_DELAY", "splitAnimator.delayPerUnit must be a non-negative number", `${path}.splitAnimator.delayPerUnit`));
    const transform = split.initialTransform;
    if (!transform || typeof transform !== "object") diagnostics.push(error("SPLIT_TRANSFORM", "splitAnimator.initialTransform is required", `${path}.splitAnimator.initialTransform`));
    else for (const [key, value] of Object.entries(transform)) if (!Number.isFinite(value)) diagnostics.push(error("SPLIT_TRANSFORM", `splitAnimator.initialTransform.${key} must be finite`, `${path}.splitAnimator.initialTransform.${key}`));
    if (split.easing === "cubic-bezier") {
      const bezier = split.bezier;
      if (!bezier || !Number.isFinite(bezier.x1) || !Number.isFinite(bezier.y1) || !Number.isFinite(bezier.x2) || !Number.isFinite(bezier.y2)) diagnostics.push(error("SPLIT_BEZIER", "cubic-bezier splitAnimator easing requires finite bezier control points", `${path}.splitAnimator.bezier`));
    }
  }

  const propertyKeyframes = animation?.propertyKeyframes;
  if (propertyKeyframes && typeof propertyKeyframes === "object") {
    const supported = new Set([
      "x", "y", "z", "width", "height", "scale", "scaleX", "scaleY", "rotation",
      "rotateX", "rotateY", "skewX", "opacity", "blur", "letterSpacing", "reveal",
      "color", "textColor", "fontSize", "fontWeight",
    ]);
    const stringProperties = new Set(["color", "textColor"]);
    for (const [property, value] of Object.entries(propertyKeyframes)) {
      if (!supported.has(property)) diagnostics.push(error("PROPERTY_KEYFRAME_PATH", `Unsupported propertyKeyframes path: ${property}`, `${path}.animation.propertyKeyframes.${property}`));
      const keyframes = (value as any)?.keyframes;
      if (!Array.isArray(keyframes) || keyframes.length === 0) diagnostics.push(error("PROPERTY_KEYFRAME_EMPTY", "propertyKeyframes entries require a non-empty keyframes array", `${path}.animation.propertyKeyframes.${property}`));
      keyframes?.forEach((keyframe: any, index: number) => {
        if (!Number.isFinite(keyframe?.time) || keyframe.time < 0) diagnostics.push(error("PROPERTY_KEYFRAME_TIME", "Keyframe time must be a finite non-negative number", `${path}.animation.propertyKeyframes.${property}.keyframes[${index}].time`));
        const validValue = stringProperties.has(property)
          ? typeof keyframe?.value === "string" && keyframe.value.length > 0
          : Number.isFinite(keyframe?.value);
        if (!validValue) diagnostics.push(error("PROPERTY_KEYFRAME_VALUE", `${stringProperties.has(property) ? "Color" : "Numeric"} keyframe value is invalid`, `${path}.animation.propertyKeyframes.${property}.keyframes[${index}].value`));
      });
    }
  }
}

function validateStyleRanges(node: TemplateNode, path: string, diagnostics: GeneratorDiagnostic[]): void {
  if (node.type !== "text" || !Array.isArray(node.spans)) return;
  for (const [index, span] of node.spans.entries()) {
    if (!Number.isInteger(span.start) || !Number.isInteger(span.end) || span.start < 0 || span.end < span.start || span.end > node.text.length) {
      diagnostics.push(error("STYLE_RANGE", "Style ranges must be UTF-16 code-unit offsets within the text", `${path}.spans[${index}]`));
    }
  }
}

export function validateGeneratedTemplate(
  artifact: TemplateDraftArtifact,
  options: GeneratorValidationOptions = {},
): ValidationResult<TemplateDraftArtifact> {
  const diagnostics: GeneratorDiagnostic[] = [];
  const engineDiagnostics = validateTextTemplateArtifact(artifact as unknown as TextTemplateArtifact, { strictControlTargets: true });
  diagnostics.push(...engineDiagnostics.map((item) => ({ ...item, path: item.nodeId ? `document.nodes.${item.nodeId}` : undefined })));

  const metadata = artifact.metadata;
  if (!SAFE_TEMPLATE_ID.test(metadata.id)) diagnostics.push(error("TEMPLATE_ID_FORMAT", "Template id must match ^[a-z0-9][a-z0-9._-]{1,127}$", "metadata.id"));
  if (!(TEMPLATE_CATEGORIES as readonly string[]).includes(metadata.category)) diagnostics.push(error("TEMPLATE_CATEGORY", `Unknown template category: ${metadata.category}`, "metadata.category"));
  if (metadata.category === "caption" && !options.allowAdminCategory) diagnostics.push(error("ADMIN_CATEGORY", "caption templates require admin authorization", "metadata.category"));
  if (artifact.timing.duration > 3600) diagnostics.push(error("API_DURATION", "Duration must be at most 3600 seconds", "timing.duration"));
  if (artifact.timing.fps > 240) diagnostics.push(error("API_FPS", "FPS must be at most 240", "timing.fps"));

  const nodeMap = new Map(artifact.document.nodes.map((node) => [node.id, node]));
  artifact.document.nodes.forEach((node, index) => {
    const path = `document.nodes[${index}]`;
    validateTemplateAnimation(node, path, diagnostics);
    validateStyleRanges(node, path, diagnostics);
    if (node.type === "text" && node.text.length > 10_000) diagnostics.push(error("TEXT_LENGTH", "Text nodes must be at most 10,000 UTF-16 code units", `${path}.text`));
    if (node.type === "text") checkTextSpacing(node.text, node.style.fontFamily, node.style.fontSize, node.style.letterSpacing, node.style.fontWeight, `${path}.style`, diagnostics);
  });
  artifact.controls.forEach((control) => {
    const path = `controls.${control.id}.target.propertyPath`;
    const node = nodeMap.get(control.target.nodeId);
    if (node) {
      if (!hasPath(node, control.target.propertyPath)) diagnostics.push(error("CONTROL_PROPERTY_PATH", "Control propertyPath does not exist on its target node", path));
      checkControlValue(control, getPath(node, control.target.propertyPath), diagnostics);
    }
    for (const [index, target] of (control.additionalTargets || []).entries()) {
      const additionalNode = nodeMap.get(target.nodeId);
      const additionalPath = `controls.${control.id}.additionalTargets[${index}].propertyPath`;
      if (additionalNode && !hasPath(additionalNode, target.propertyPath)) diagnostics.push(error("CONTROL_PROPERTY_PATH", "Additional control propertyPath does not exist on its target node", additionalPath));
    }
  });

  checkColorStrings(artifact, "", diagnostics);
  checkUris(artifact, "", diagnostics);
  checkFonts(artifact, "", options, diagnostics);
  validateTemplateDependencies(artifact, diagnostics);
  return { ok: !diagnostics.some((item) => item.severity === "error"), value: artifact, diagnostics };
}

function effectDefinitionForZod(input: EffectGenerationInput, config: TextEffectConfig, generated: GeneratedEffect): Record<string, unknown> {
  return {
    id: input.id,
    name: input.name,
    category: input.category,
    description: input.description ?? "",
    tags: input.tags ?? [],
    schemaVersion: 2,
    font: { family: config.fontFamily, weight: config.fontWeight, style: config.fontStyle, letterSpacing: config.letterSpacing, lineHeight: config.lineHeight },
    fills: [{ type: config.fillType, color: config.fillColor, patternType: config.patternType, gradient: { angle: config.fillGradientAngle, stops: config.fillGradientStops }, perCharFillEnabled: config.perCharFillEnabled, charFillColors: config.charFillColors }],
    strokes: [{ enabled: config.strokeEnabled, color: config.strokeColor, width: config.strokeWidth, position: config.strokePosition, opacity: config.strokeOpacity, lineJoin: config.strokeLineJoin, blur: config.strokeBlur, type: config.strokeType === "single" ? "solid" : "gradient", colorSecondary: config.strokeColorSecondary, widthSecondary: config.strokeWidthSecondary, fadeRange: config.strokeFadeRange === undefined ? undefined : [0, config.strokeFadeRange] }],
    shadows: [{ enabled: config.shadowEnabled, type: config.shadowType, color: config.shadowColor, blur: config.shadowBlur, offset: { x: config.shadowOffsetX, y: config.shadowOffsetY }, opacity: config.shadowOpacity }],
    bevel: config.bevelEnabled ? { enabled: true, depth: config.bevelDepth, highlight: config.bevelHighlight, shadow: config.bevelShadow, direction: config.bevelDirection, coreColor: config.bevelCoreColor, edgeColor: config.bevelEdgeColor, edgeWidth: config.bevelEdgeWidth, blur: config.bevelBlur, blurColor: config.bevelBlurColor, perspectiveEnabled: config.bevelPerspectiveEnabled, vanishingPointX: config.bevelVanishingPointX, vanishingPointY: config.bevelVanishingPointY, focalLength: config.bevelFocalLength } : undefined,
    glows: config.glowLayers,
    panel: { enabled: config.panelEnabled, color: config.panelColor, opacity: config.panelOpacity, radius: config.panelRadius, padding: { x: config.panelPaddingX, y: config.panelPaddingY }, stroke: { enabled: config.panelStrokeEnabled, color: config.panelStrokeColor, width: config.panelStrokeWidth } },
    stack: config.stackEnabled ? { enabled: true, count: config.stackCount ?? 1, offsetX: config.stackOffsetX ?? 0, offsetY: config.stackOffsetY ?? 0, opacityDecay: config.stackOpacityDecay ?? 0, color1: config.stackColor1, color2: config.stackColor2, color3: config.stackColor3, color4: config.stackColor4 } : undefined,
    scene: generated.scene,
  };
}

export function validateGeneratedEffect(
  input: EffectGenerationInput,
  generated: GeneratedEffect,
  options: GeneratorValidationOptions = {},
): ValidationResult<GeneratedEffect> {
  const diagnostics: GeneratorDiagnostic[] = [];
  const config = resolveEffectConfig(input.config);
  if (!SAFE_EFFECT_ID.test(input.id)) diagnostics.push(error("EFFECT_ID_FORMAT", "Effect id must match ^[a-z0-9-]+$", "id"));
  if (!(EFFECT_CATEGORIES as readonly string[]).includes(input.category)) diagnostics.push(error("EFFECT_CATEGORY", `Unknown effect category: ${input.category}`, "category"));
  if (input.category === "caption" && !options.allowAdminCategory) diagnostics.push(error("ADMIN_CATEGORY", "caption effects require admin authorization", "category"));
  if (!config.text.trim()) diagnostics.push(error("EMPTY_TEXT", "Effect text must not be empty", "config.text"));
  if (!Number.isFinite(config.canvasWidth) || config.canvasWidth <= 0 || !Number.isFinite(config.canvasHeight) || config.canvasHeight <= 0) diagnostics.push(error("CANVAS_SIZE", "Effect canvas dimensions must be positive finite numbers", "config.canvas"));
  if (!Number.isInteger(config.fontWeight) || config.fontWeight < 100 || config.fontWeight > 900) diagnostics.push(error("FONT_WEIGHT", "Font weight must be an integer from 100 to 900", "config.fontWeight"));
  validateEffectScene(generated.scene, diagnostics);
  const zodResult = validateEffectDefinition(effectDefinitionForZod(input, config, generated));
  if (!zodResult.success) diagnostics.push(...formatValidationErrors(zodResult.error).map((message) => error("ENGINE_ZOD", message)));
  checkColorStrings(config, "config", diagnostics);
  checkFonts(config, "config", options, diagnostics);
  checkTextSpacing(config.text, config.fontFamily, config.fontSize, config.letterSpacing, config.fontWeight, "config", diagnostics);
  return { ok: !diagnostics.some((item) => item.severity === "error"), value: generated, diagnostics };
}

export function formatDiagnostics(diagnostics: GeneratorDiagnostic[]): string {
  return diagnostics.map((item) => `${item.severity.toUpperCase()} ${item.code}: ${item.message}${item.path ? ` (${item.path})` : ""}`).join("\n");
}
