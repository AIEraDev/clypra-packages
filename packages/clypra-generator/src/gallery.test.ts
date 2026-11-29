import { existsSync } from "node:fs";
import { readFile, readdir } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { buildEffect, buildTemplate } from "./generator.js";
import { validateGeneratedEffect, validateGeneratedTemplate } from "./validation.js";

const galleryRoot = resolve(process.env.CLYPRA_GALLERY_ROOT ?? resolve(dirname(fileURLToPath(import.meta.url)), "../../../../clypra/.agents/skills/clypra-text-generator/gallery"));

function channel(value: string): number {
  return Number.parseInt(value, 16) / 255;
}

function luminance(color: string): number {
  const hex = color.replace("#", "");
  const rgb = hex.length === 3
    ? [channel(hex[0] + hex[0]), channel(hex[1] + hex[1]), channel(hex[2] + hex[2])]
    : [channel(hex.slice(0, 2)), channel(hex.slice(2, 4)), channel(hex.slice(4, 6))];
  return rgb.reduce((sum, value, index) => sum + (value <= 0.03928 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4) * [0.2126, 0.7152, 0.0722][index], 0);
}

function contrastRatio(foreground: string, background: string): number {
  const light = Math.max(luminance(foreground), luminance(background));
  const dark = Math.min(luminance(foreground), luminance(background));
  return (light + 0.05) / (dark + 0.05);
}

function backgroundForText(textNode: any, nodes: any[]): string {
  const centerX = textNode.x + Number(textNode.width) / 2;
  const centerY = textNode.y + Number(textNode.height) / 2;
  const candidates = nodes.filter((node) => node.type === "shape" && node.style?.fillColor && centerX >= node.x && centerX <= node.x + node.width && centerY >= node.y && centerY <= node.y + node.height);
  candidates.sort((left, right) => left.width * left.height - right.width * right.height);
  return candidates[0]?.style.fillColor ?? "#000000";
}

function assertTemplateQuality(artifact: any, id: string): void {
  const textNodes = artifact.document.nodes.filter((node: any) => node.type === "text");
  const height = artifact.document.canvas.height;
  expect(textNodes.length, `${id} needs text`).toBeGreaterThan(0);
  for (const node of textNodes) {
    expect(node.style.fontSize, `${id}/${node.id} text is too small`).toBeGreaterThanOrEqual(32);
    expect(node.style.textColor, `${id}/${node.id} needs a hex text colour`).toMatch(/^#[\da-f]{6}$/i);
    const background = backgroundForText(node, artifact.document.nodes);
    expect(background, `${id}/${node.id} needs a hex background colour`).toMatch(/^#[\da-f]{6}$/i);
    expect(contrastRatio(node.style.textColor, background), `${id}/${node.id} contrast against ${background}`).toBeGreaterThanOrEqual(4.5);
  }
  for (const node of textNodes.filter((candidate: any) => candidate.role === "secondary")) {
    const background = backgroundForText(node, artifact.document.nodes);
    expect(node.style.fontSize, `${id}/${node.id} secondary text should be at least 3% of frame height`).toBeGreaterThanOrEqual(height * 0.03);
    expect(contrastRatio(node.style.textColor, background), `${id}/${node.id} secondary contrast against ${background}`).toBeGreaterThanOrEqual(4.5);
  }
  if (artifact.metadata.category === "lower-third") {
    expect(textNodes.find((node: any) => node.role === "primary")?.style.fontSize, `${id} primary text should be about 4% of frame height`).toBeGreaterThanOrEqual(height * 0.04);
  }
  if (artifact.metadata.category === "cta") {
    expect(textNodes.find((node: any) => node.role === "primary")?.style.fontSize, `${id} headline should be about 8% of frame height`).toBeGreaterThanOrEqual(height * 0.08);
    const buttonLabel = textNodes.find((node: any) => node.id === "button-label");
    expect(buttonLabel, `${id} must expose the actual button-label text node`).toBeDefined();
    expect(buttonLabel?.style.fontSize, `${id} button label should be at least 3.5% of frame height`).toBeGreaterThanOrEqual(height * 0.035);
  }
}

describe("text generator gallery", () => {
  it.skipIf(!existsSync(join(galleryRoot, "index.json"))) ("keeps every entry strict-valid and previewed", async () => {
    const index = JSON.parse(await readFile(join(galleryRoot, "index.json"), "utf8")) as { entries: Array<{ id: string; kind: "effect" | "template" }> };
    expect(index.entries).toHaveLength(12);
    for (const entry of index.entries) {
      const directory = join(galleryRoot, entry.id);
      const input = JSON.parse(await readFile(join(directory, "entry.json"), "utf8"));
      const notes = await readFile(join(directory, "notes.md"), "utf8");
      expect(existsSync(join(directory, "preview.png")), `${entry.id} is missing preview.png`).toBe(true);
      expect(notes.trim().split(/\r?\n/).length, `${entry.id} notes.md is too long`).toBeLessThanOrEqual(12);
      expect((await readdir(directory)).sort()).toEqual(expect.arrayContaining(["entry.json", "notes.md", "preview.png"]));
      if (entry.kind === "effect") {
        const generated = buildEffect(input);
        expect(validateGeneratedEffect(input, generated, { fontCatalog: ["Poppins"], strictFontCatalog: true }).ok, entry.id).toBe(true);
      } else {
        const generated = buildTemplate(input);
        expect(validateGeneratedTemplate(generated.artifact, { fontCatalog: ["Poppins"], strictFontCatalog: true }).ok, entry.id).toBe(true);
        assertTemplateQuality(generated.artifact, entry.id);
      }
    }
  });
});
