import { describe, expect, it } from "vitest";
import { existsSync } from "node:fs";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { defaultConfig } from "@clypra-studio/engine";
import { createCanvas as nodeCreateCanvas } from "@napi-rs/canvas";
import { buildEffect, buildTemplate, resolveEffectConfig } from "./generator.js";
import { EDITOR_FONT_CATALOG } from "./editorFontCatalog.js";
import { validateGeneratedEffect, validateGeneratedTemplate, EFFECT_CATEGORIES, TEMPLATE_CATEGORIES } from "./validation.js";
import { templateContentBounds, writeEffectBundle, writeTemplateBundle } from "./delivery.js";
import { renderMotionFilmstrip } from "./preview.js";

(globalThis as typeof globalThis & { __clypraCreateCanvas?: typeof nodeCreateCanvas }).__clypraCreateCanvas = nodeCreateCanvas;

const apiRoot = resolve(dirname(fileURLToPath(import.meta.url)), "../../../../clypra-api");
const apiCheckoutAvailable = existsSync(join(apiRoot, "src/constants.ts"));

describe("Clypra generator", () => {
  it("normalizes a template and removes server-owned revision fields", () => {
    const generated = buildTemplate({
      id: "title",
      label: "Title",
      category: "title-card",
      duration: 2,
      nodes: [{ id: "title", type: "text", x: 0, y: 0, width: 500, height: 100, text: "Default", style: { fontFamily: "Inter", fontSize: 48, fontWeight: 400, textColor: "#fff" } }],
    });
    expect(generated.artifact.schemaVersion).toBe(4);
    expect("revision" in generated.artifact).toBe(false);
    expect("previews" in generated.artifact).toBe(false);
  });

  it("uses UTF-16 offsets for emoji style ranges", () => {
    const generated = buildTemplate({
      id: "emoji",
      label: "Emoji",
      category: "title-card",
      duration: 2,
      nodes: [{ id: "title", type: "text", x: 0, y: 0, width: 500, height: 100, text: "😀A", spans: [{ start: 0, end: 2, color: "#fff" }], style: { fontFamily: "Inter", fontSize: 48, fontWeight: 400, textColor: "#fff" } }],
    });
    const result = validateGeneratedTemplate(generated.artifact);
    expect(result.diagnostics.some((item) => item.code === "STYLE_RANGE")).toBe(false);
  });

  it("rejects a control path that does not exist", () => {
    const generated = buildTemplate({
      id: "bad-control",
      label: "Bad control",
      category: "title-card",
      duration: 2,
      nodes: [{ id: "title", type: "text", x: 0, y: 0, width: 500, height: 100, text: "Default", style: { fontFamily: "Inter", fontSize: 48, fontWeight: 400, textColor: "#fff" } }],
      controls: [{ id: "missing", label: "Missing", type: "text", defaultValue: "x", target: { nodeId: "title", propertyPath: "style.noSuchProperty" } }],
    });
    const result = validateGeneratedTemplate(generated.artifact);
    expect(result.ok).toBe(false);
    expect(result.diagnostics.some((item) => item.code === "CONTROL_PROPERTY_PATH")).toBe(true);
  });

  it("builds an effect scene with canonical schema and stable layers", () => {
    const input = { id: "neon-title", name: "Neon title", category: "neon", config: { ...defaultConfig, effectName: "Neon title" } };
    const generated = buildEffect(input);
    const result = validateGeneratedEffect(input, generated);
    expect(result.ok).toBe(true);
    expect(generated.scene.schemaVersion).toBe(2);
    expect(generated.scene.effectLayers.map((layer) => layer.id)).toEqual(["panel", "glow-1", "glow-2", "glow-3", "shadow", "extrusion", "duplicate-stack", "stroke", "fill", "mask", "compositor"]);
  });

  it("merges partial effect input over fresh engine defaults", () => {
    const generated = buildEffect({
      id: "partial-effect",
      name: "Partial effect",
      category: "outline",
      config: { text: "PARTIAL", fontFamily: "Poppins", autoFitText: true },
    });

    expect(generated.effect.text).toBe("PARTIAL");
    expect(generated.effect.autoFitText).toBe(true);
    expect(generated.effect.panelPaddingX).toBe(defaultConfig.panelPaddingX);
    expect(generated.effect.glowLayers).toEqual(defaultConfig.glowLayers);
    expect(resolveEffectConfig({ glowLayers: [{ enabled: true, color: "#00E5FF", blur: 18, opacity: 85, type: "outer" }] }).glowLayers).toHaveLength(1);
  });

  it("accepts every Studio text texture pattern", () => {
    const patternTypes = ["chalk", "noise", "grunge", "carbon", "stripes", "film", "brushed", "marble", "halftone", "paper"] as const;
    for (const patternType of patternTypes) {
      const input = {
        id: `pattern-${patternType}`,
        name: `Pattern ${patternType}`,
        category: "grunge",
        config: { text: "TEXTURE", fillType: "pattern" as const, patternType, fillColor: "#FFFFFF" },
      };
      const generated = buildEffect(input);
      const result = validateGeneratedEffect(input, generated);
      expect(result.ok, `${patternType}: ${JSON.stringify(result.diagnostics)}`).toBe(true);
      expect(generated.effect.patternType).toBe(patternType);
      expect(generated.scene.effectLayers.find((layer) => layer.id === "fill")?.params.patternType).toBe(patternType);
    }
  });

  it("preserves the full Studio effect capability surface", () => {
    const input = {
      id: "full-spectrum",
      name: "Full spectrum",
      category: "3d",
      config: {
        text: "FULL SPECTRUM",
        effectName: "Full spectrum",
        fontFamily: "Poppins",
        fontWeight: 800,
        fontStyle: "italic" as const,
        fontSize: 78,
        letterSpacing: 5,
        lineHeight: 1.15,
        fillType: "linear" as const,
        fillColor: "#F7F7FF",
        fillGradientAngle: 90,
        fillGradientStops: [{ color: "#FFFFFF", offset: 0 }, { color: "#6D5DFB", offset: 100 }],
        perCharFillEnabled: true,
        charFillColors: ["#FF3D6E", "#FFD166", "#00E5FF"],
        strokeEnabled: true,
        strokeColor: "#101426",
        strokeWidth: 5,
        strokePosition: "outside" as const,
        strokeOpacity: 95,
        strokeLineJoin: "bevel" as const,
        strokeBlur: 2,
        strokeType: "neon" as const,
        strokeColorSecondary: "#00E5FF",
        strokeWidthSecondary: 2,
        strokeFadeRange: 35,
        glowLayers: [
          { enabled: true, color: "#00E5FF", blur: 18, opacity: 80, type: "outer" as const, strength: 4, spread: 8 },
          { enabled: true, color: "#6D5DFB", blur: 32, opacity: 55, type: "outer" as const, strength: 3, spread: 12 },
          { enabled: true, color: "#FF3D6E", blur: 46, opacity: 35, type: "inner" as const, strength: 2, spread: 5 },
        ],
        shadowEnabled: true,
        shadowType: "inner" as const,
        shadowColor: "#000000",
        shadowBlur: 6,
        shadowOffsetX: 2,
        shadowOffsetY: 3,
        shadowOpacity: 70,
        bevelEnabled: true,
        bevelDepth: 7,
        bevelHighlight: "#FFFFFF",
        bevelShadow: "#111111",
        bevelDirection: "bottom-right" as const,
        bevelCoreColor: "#DDDDDD",
        bevelEdgeColor: "#6D5DFB",
        bevelEdgeWidth: 3,
        bevelBlur: 2,
        bevelBlurColor: "#5B4BDB",
        bevelPerspectiveEnabled: true,
        bevelVanishingPointX: 40,
        bevelVanishingPointY: 80,
        bevelFocalLength: 400,
        stackEnabled: true,
        stackCount: 4,
        stackOffsetX: 7,
        stackOffsetY: -6,
        stackOpacityDecay: 18,
        stackColor1: "#FF3D6E",
        stackColor2: "#FFD166",
        stackColor3: "#00E5FF",
        stackColor4: "#AA00FF",
        panelEnabled: true,
        panelColor: "#0B1020",
        panelOpacity: 88,
        panelRadius: 20,
        panelPaddingX: 30,
        panelPaddingY: 14,
        panelStrokeEnabled: true,
        panelStrokeColor: "#6D5DFB",
        panelStrokeWidth: 2,
        canvasWidth: 1000,
        canvasHeight: 240,
        textPosX: "center" as const,
        textPosY: "middle" as const,
        autoFitText: true,
        wrapText: true,
      },
    };

    const generated = buildEffect(input);
    const result = validateGeneratedEffect(input, generated, { fontCatalog: ["Poppins"], strictFontCatalog: true });
    expect(result.ok, JSON.stringify(result.diagnostics)).toBe(true);
    expect(generated.effect.fillType).toBe("linear");
    expect(generated.effect.perCharFillEnabled).toBe(true);
    expect(generated.effect.glowLayers).toHaveLength(3);
    expect(generated.effect.bevelPerspectiveEnabled).toBe(true);
    expect(generated.effect.stackEnabled).toBe(true);
    expect(generated.effect.panelStrokeEnabled).toBe(true);
    expect(generated.scene.text.autoFitText).toBe(true);
    expect(generated.scene.effectLayers.find((layer) => layer.id === "stroke")?.params.strokeFadeRange).toBe(35);
  });

  it("rejects wrong effect layer order and out-of-range keyframes", () => {
    const input = { id: "neon-title", name: "Neon title", category: "neon", config: { ...defaultConfig, effectName: "Neon title" } };
    const generated = buildEffect(input);
    generated.scene.effectLayers.reverse();
    generated.scene.timeline.tracks.push({ layerId: "stroke", paramPath: "strokeWidth", keyframes: [{ time: 0, value: 999 }] });
    const result = validateGeneratedEffect(input, generated);
    expect(result.ok).toBe(false);
    expect(result.diagnostics.some((item) => item.code === "LAYER_ORDER")).toBe(true);
    expect(result.diagnostics.some((item) => item.code === "KEYFRAME_RANGE")).toBe(true);
  });

  it("rejects editor-unbundled families and weights from the generated catalog", () => {
    const input = {
      id: "font-check",
      name: "Font check",
      category: "neon",
      config: { ...defaultConfig, fontFamily: "Poppins", fontWeight: 900 },
    };
    const generated = buildEffect(input);
    const result = validateGeneratedEffect(input, generated, {
      fontCatalog: EDITOR_FONT_CATALOG,
      strictFontCatalog: true,
    });
    expect(result.ok).toBe(false);
    expect(result.diagnostics).toEqual(expect.arrayContaining([
      expect.objectContaining({ code: "FONT_WEIGHT_NOT_IN_CATALOG", path: "config.fontWeight" }),
    ]));

    const unsupported = { ...input, config: { ...input.config, fontFamily: "Fira Code", fontWeight: 700 } };
    const unsupportedResult = validateGeneratedEffect(unsupported, buildEffect(unsupported), {
      fontCatalog: EDITOR_FONT_CATALOG,
      strictFontCatalog: true,
    });
    expect(unsupportedResult.diagnostics).toEqual(expect.arrayContaining([
      expect.objectContaining({ code: "FONT_NOT_IN_CATALOG", path: "config.fontFamily" }),
    ]));
  });

  it("rejects compressed word spacing", () => {
    const input = {
      id: "tight-caption",
      name: "Tight caption",
      category: "caption",
      config: {
        ...defaultConfig,
        text: "THIS CHANGES EVERYTHING",
        letterSpacing: -40,
      },
    };
    const result = validateGeneratedEffect(input, buildEffect(input), { allowAdminCategory: true });
    expect(result.ok).toBe(false);
    expect(result.diagnostics).toEqual(expect.arrayContaining([
      expect.objectContaining({ code: "LETTER_SPACING_TOO_TIGHT", path: "config.letterSpacing" }),
    ]));
  });

  it.skipIf(!apiCheckoutAvailable)("keeps generator category lists equal to the API whitelists", async () => {
    const constants = await import(pathToFileURL(join(apiRoot, "src/constants.ts")).href);
    expect([...EFFECT_CATEGORIES]).toEqual([...constants.TEXT_EFFECT_CATEGORIES]);
    expect([...TEMPLATE_CATEGORIES]).toEqual([...constants.TEXT_TEMPLATE_CATEGORIES]);
  });

  it.skipIf(!apiCheckoutAvailable)("writes exact upload envelopes accepted by the API validators", async () => {
    const [effectsService, templatesService] = await Promise.all([
      import(pathToFileURL(join(apiRoot, "src/features/text-effects/textEffects.service.ts")).href),
      import(pathToFileURL(join(apiRoot, "src/features/text-templates/textTemplates.service.ts")).href),
    ]);
    const root = await mkdtemp(join(tmpdir(), "clypra-generator-"));
    const png = Uint8Array.from([137, 80, 78, 71]);
    try {
      const effectInput = { id: "neon-title", name: "Neon title", category: "neon", config: { ...defaultConfig, effectName: "Neon title" } };
      const effect = buildEffect(effectInput);
      const effectBundle = await writeEffectBundle(root, effect, { frames: [{ index: 0, time: 0, png }], diagnostics: [] });
      const effectEnvelope = JSON.parse(await readFile(effectBundle.files[0], "utf8"));
      expect(effectEnvelope).toMatchObject({ effect: { id: "neon-title" }, thumbnailDataUrl: "data:image/png;base64,iVBORw==" });
      expect(effectsService.validateEffectPayload(effectEnvelope.effect).valid).toBe(true);

      const template = buildTemplate({ id: "title", label: "Title", category: "title-card", duration: 2, nodes: [{ id: "title", type: "text", x: 0, y: 0, width: 500, height: 100, text: "Default", style: { fontFamily: "Inter", fontSize: 48, fontWeight: 400, textColor: "#fff" } }] });
      const templateBundle = await writeTemplateBundle(root, template, { frames: [{ index: 0, time: 0, png }], diagnostics: [] });
      const templateEnvelope = JSON.parse(await readFile(templateBundle.files[0], "utf8"));
      expect(templateEnvelope).toMatchObject({ template: { schemaVersion: 4, metadata: { id: "title" } }, thumbnailDataUrl: "data:image/png;base64,iVBORw==" });
      expect(templatesService.validateTemplatePayload(templateEnvelope.template).valid).toBe(true);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it("rejects missing thumbnails and legacy template layers", async () => {
    expect(() => buildTemplate({ id: "legacy", label: "Legacy", category: "title-card", duration: 2, layers: [] })).toThrow("Legacy");
    const root = await mkdtemp(join(tmpdir(), "clypra-generator-"));
    try {
      const template = buildTemplate({ id: "title", label: "Title", category: "title-card", duration: 2, nodes: [] });
      await expect(writeTemplateBundle(root, template, { frames: [], diagnostics: [] })).rejects.toThrow(/preview|thumbnail/);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it("computes padded template thumbnail bounds without cropping full-canvas backdrops", () => {
    const template = buildTemplate({
      id: "thumbnail-crop",
      label: "Thumbnail crop",
      category: "title-card",
      duration: 2,
      canvasWidth: 640,
      canvasHeight: 360,
      nodes: [
        { id: "scrim", type: "shape", x: 0, y: 0, width: 640, height: 360, style: { fillColor: "rgba(0,0,0,.5)" } },
        { id: "title", type: "text", x: 180, y: 120, width: 280, height: 80, text: "Title", style: { fontFamily: "Inter", fontSize: 48, fontWeight: 400, textColor: "#fff" } },
      ],
    });
    const bounds = templateContentBounds(template);
    expect(bounds?.x).toBe(156);
    expect(bounds?.y).toBe(96);
    expect(bounds?.width).toBe(328);
    expect(bounds?.height).toBe(128);
  });

  it("validates seeded split animation and property keyframes, and renders a deterministic filmstrip", () => {
    const generated = buildTemplate({
      id: "motion-regression",
      label: "Motion regression",
      category: "kinetic-type",
      duration: 3,
      fps: 30,
      canvasWidth: 640,
      canvasHeight: 360,
      timing: {
        duration: 3,
        fps: 30,
        durationPolicy: "stretch",
        intro: { start: 0, end: 0.9 },
        outro: { start: 2.5, end: 3 },
      },
      nodes: [
        {
          id: "backdrop",
          type: "shape",
          shapeType: "rectangle",
          x: 0,
          y: 0,
          width: 640,
          height: 360,
          style: { fillColor: "#101426" },
          animation: { in: "none", out: "none", inDuration: 0, outDuration: 0, hold: "full" },
        },
        {
          id: "headline",
          type: "text",
          text: "MOTION",
          x: 80,
          y: 140,
          width: 480,
          height: 80,
          style: { fontFamily: "Inter", fontSize: 56, fontWeight: 700, textColor: "#FFFFFF" },
          splitAnimator: {
            splitBy: "character",
            direction: "random",
            randomSeed: 42,
            overlap: 0.35,
            delayPerUnit: 0,
            easing: "ease-out",
            initialTransform: { y: 36, opacity: 0, blur: 4 },
          },
          animation: {
            in: "none",
            out: "fade",
            inDuration: 0,
            outDuration: 0.4,
            hold: "full",
            propertyKeyframes: {
              x: { keyframes: [{ time: 0.2, value: 80 }, { time: 0.8, value: 96, easing: "ease-out" }] },
              fontSize: { keyframes: [{ time: 0, value: 56 }, { time: 1, value: 64 }] },
              rotation: { keyframes: [{ time: 0, value: -2 }, { time: 1, value: 2 }] },
            },
          },
        },
      ],
    });

    const result = validateGeneratedTemplate(generated.artifact);
    expect(result.ok, JSON.stringify(result.diagnostics)).toBe(true);
    const filmstrip = renderMotionFilmstrip(generated, 8);
    expect(filmstrip.frames).toHaveLength(12);
    expect(filmstrip.deterministic).toBe(true);
    expect(filmstrip.diagnostics).toEqual([]);
  });

  it("requires a seed for random split animation", () => {
    const generated = buildTemplate({
      id: "unseeded-motion",
      label: "Unseeded motion",
      category: "kinetic-type",
      duration: 2,
      nodes: [{
        id: "headline",
        type: "text",
        text: "MOTION",
        x: 0,
        y: 0,
        width: 400,
        height: 80,
        style: { fontFamily: "Inter", fontSize: 48, fontWeight: 700, textColor: "#FFFFFF" },
        splitAnimator: { splitBy: "character", direction: "random" },
        animation: { in: "none", out: "none", inDuration: 0, outDuration: 0, hold: "full" },
      }],
    });
    const result = validateGeneratedTemplate(generated.artifact);
    expect(result.ok).toBe(false);
    expect(result.diagnostics.some((item) => item.code === "SPLIT_RANDOM_SEED")).toBe(true);
  });
});
