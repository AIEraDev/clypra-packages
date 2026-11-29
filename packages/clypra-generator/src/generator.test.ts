import { describe, expect, it } from "vitest";
import { existsSync } from "node:fs";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { defaultConfig } from "@clypra-studio/engine";
import { buildEffect, buildTemplate } from "./generator.js";
import { validateGeneratedEffect, validateGeneratedTemplate, EFFECT_CATEGORIES, TEMPLATE_CATEGORIES } from "./validation.js";
import { writeEffectBundle, writeTemplateBundle } from "./delivery.js";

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
});
