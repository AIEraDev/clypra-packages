import { createCanvas } from "@napi-rs/canvas";
import { describe, expect, it } from "vitest";
import { renderCanonicalToCanvas, renderTextTemplateToCanvas, resolveTextTemplateArtifact } from "./index.js";
import { normalizeTextTemplateArtifact } from "../textTemplates/normalize.js";

describe("canonical capability renderers", () => {
  const legacyPayload = {
    id: "callout",
    label: "Callout",
    category: "callout",
    duration: 2,
    canvasWidth: 800,
    canvasHeight: 300,
    layers: [{ id: "title", kind: "text", x: 200, y: 90, width: 400, height: 100, content: "Default" }],
  };

  it("unwraps nested canonical payloads and does not render catalog summaries", () => {
    const artifact = resolveTextTemplateArtifact({ templateData: legacyPayload });
    expect(artifact?.kind).toBe("text-template");
    expect(resolveTextTemplateArtifact({ id: "summary-only", revisionId: "rev-1", thumbnailUrl: "thumb" })).toBeNull();
  });

  it("renders a canonical template through the dispatch facade", () => {
    const artifact = normalizeTextTemplateArtifact({
      ...legacyPayload,
      layers: [
        { id: "plate", kind: "shape", x: 100, y: 60, width: 600, height: 180, color: "#ff0000" },
        { id: "title", kind: "text", x: 200, y: 100, width: 400, height: 80, content: "Rendered", fontFamily: "Arial", fontSize: 42, color: "#ffffff" },
      ],
    });
    const canvas = createCanvas(800, 300);
    const context = canvas.getContext("2d");
    const result = renderCanonicalToCanvas(context as any, {
      capability: "text-template",
      artifact,
      context: { environment: "editor", time: 1, width: 800, height: 300 },
    });
    const alpha = context.getImageData(0, 0, 800, 300).data;
    expect(result.capability).toBe("text-template");
    expect(result.compiledTemplate?.layers).toHaveLength(2);
    expect(Array.from(alpha).some((value, index) => index % 4 === 3 && value > 0)).toBe(true);
  });

  it("applies control values in the same renderer used by preview and export", () => {
    const artifact = normalizeTextTemplateArtifact({
      ...legacyPayload,
      controls: [{ id: "headline", label: "Headline", type: "text", defaultValue: "Default", target: { nodeId: "title", propertyPath: "text" } }],
    });
    const canvas = createCanvas(800, 300);
    const result = renderTextTemplateToCanvas(canvas.getContext("2d") as any, {
      artifact,
      context: { environment: "export", time: 1, controlValues: { headline: "Updated" } },
    });
    expect(result.compiledTemplate?.layers.find((layer) => layer.id === "title")?.text).toBe("Updated");
  });

  it("preserves and evaluates legacy property keyframes", () => {
    const artifact = resolveTextTemplateArtifact({
      ...legacyPayload,
      duration: 2,
      layers: [{
        id: "moving-title",
        kind: "text",
        x: { keyframes: [{ time: 0, value: 100 }, { time: 2, value: 500 }] },
        y: 100,
        width: 200,
        height: 80,
        content: "Moving",
      }],
    });
    expect(artifact).not.toBeNull();
    const result = renderTextTemplateToCanvas(createCanvas(800, 300).getContext("2d") as any, {
      artifact: artifact!,
      context: { environment: "preview", time: 1 },
    });
    expect(result.compiledTemplate?.layers[0]?.x).toBe(300);
  });

  it("evaluates typewriter motion bundles into visible text at each frame", () => {
    const artifact = resolveTextTemplateArtifact({
      ...legacyPayload,
      duration: 2,
      layers: [{
        id: "typewriter-title",
        kind: "text",
        x: 100,
        y: 100,
        width: 600,
        height: 80,
        content: "TYPEWRITER",
        animation: { in: "typewriter", out: "none", inDuration: 1, outDuration: 0, hold: "full" },
      }],
    });
    const result = renderTextTemplateToCanvas(createCanvas(800, 300).getContext("2d") as any, {
      artifact: artifact!,
      context: { environment: "studio", time: 0.5 },
    });
    expect(result.compiledTemplate?.layers[0]?.text).toBe("TYPEW");
  });

  function renderLegacyLayer(layer: Record<string, unknown>, background = "transparent", time = 0) {
    const artifact = normalizeTextTemplateArtifact({
      id: "opacity-probe",
      duration: 1,
      canvasWidth: 100,
      canvasHeight: 100,
      layers: [layer],
    });
    const canvas = createCanvas(100, 100);
    const context = canvas.getContext("2d");
    if (background !== "transparent") {
      context.fillStyle = background;
      context.fillRect(0, 0, 100, 100);
    }
    renderTextTemplateToCanvas(context as any, {
      artifact,
      context: { environment: "preview", time },
    });
    return { artifact, context, pixel: Array.from(context.getImageData(50, 50, 1, 1).data) };
  }

  it("composes shape fill opacity exactly once, including animation alpha", () => {
    const styleOnly = renderLegacyLayer({
      id: "shape",
      kind: "shape",
      x: 0,
      y: 0,
      width: 100,
      height: 100,
      color: "#000000",
      opacity: 0.5,
    });
    const animationOnly = renderLegacyLayer({
      id: "shape",
      kind: "shape",
      x: 0,
      y: 0,
      width: 100,
      height: 100,
      color: "#000000",
      animation: { in: "fade", out: "none", inDuration: 1, outDuration: 0, hold: "full" },
    }, "transparent", 0.5);
    const both = renderLegacyLayer({
      id: "shape",
      kind: "shape",
      x: 0,
      y: 0,
      width: 100,
      height: 100,
      color: "#000000",
      opacity: 0.5,
      animation: { in: "fade", out: "none", inDuration: 1, outDuration: 0, hold: "full" },
    }, "transparent", 0.5);

    const styleAlpha = styleOnly.pixel[3] as number;
    const animationAlpha = animationOnly.pixel[3] as number;
    const bothAlpha = both.pixel[3] as number;
    expect(styleAlpha).toBeGreaterThan(120);
    expect(styleAlpha).toBeLessThan(135);
    expect(animationAlpha).toBeGreaterThan(0);
    expect(bothAlpha).toBeGreaterThan(0);
    expect(bothAlpha).toBeCloseTo((styleAlpha * animationAlpha) / 255, 0);
  });

  it("accepts rgba fill colors without requiring fillOpacity", () => {
    const result = renderLegacyLayer({
      id: "scrim",
      kind: "shape",
      x: 0,
      y: 0,
      width: 100,
      height: 100,
      color: "rgba(5, 6, 10, 0.55)",
    }, "#F2F2F2");
    expect(result.pixel[0]).toBeGreaterThanOrEqual(108);
    expect(result.pixel[0]).toBeLessThanOrEqual(115);
    expect(result.pixel[1]).toBeGreaterThanOrEqual(108);
    expect(result.pixel[1]).toBeLessThanOrEqual(115);
  });

  it("keeps container and text-panel opacity separate from node animation alpha", () => {
    const container = renderLegacyLayer({
      id: "container",
      kind: "container",
      x: 0,
      y: 0,
      width: 100,
      height: 100,
      containerProperties: {
        backgroundColor: "#000000",
        backgroundOpacity: 0.5,
        layout: { type: "absolute", direction: "row", gap: 0, alignItems: "start", justifyContent: "start" },
      },
    });
    const textPanel = renderLegacyLayer({
      id: "text",
      kind: "text",
      x: 40,
      y: 40,
      width: 20,
      height: 20,
      textProperties: {
        content: "",
        fontFamily: "Arial",
        fontSize: 12,
        color: "rgba(0,0,0,0)",
        backgroundPanel: { color: "#000000", opacity: 0.5, paddingTop: 20, paddingRight: 20, paddingBottom: 20, paddingLeft: 20 },
      },
    });
    expect(container.pixel[3]).toBeGreaterThanOrEqual(120);
    expect(container.pixel[3]).toBeLessThanOrEqual(135);
    expect(textPanel.pixel[3]).toBeGreaterThanOrEqual(120);
    expect(textPanel.pixel[3]).toBeLessThanOrEqual(135);
  });

  it("does not fold media style opacity into the compiled node alpha", () => {
    const result = renderLegacyLayer({
      id: "media",
      kind: "image",
      x: 0,
      y: 0,
      width: 100,
      height: 100,
      url: "data:image/png;base64,fixture",
      opacity: 0.5,
    });
    expect(result.artifact.document.nodes[0]?.type).toBe("media");
    const compiled = renderTextTemplateToCanvas(result.context as any, {
      artifact: result.artifact,
      context: { environment: "preview", time: 0 },
    });
    expect(compiled.compiledTemplate?.layers[0]?.opacity).toBe(1);
    expect(compiled.compiledTemplate?.layers[0]?.style?.opacity).toBe(0.5);
  });
});
