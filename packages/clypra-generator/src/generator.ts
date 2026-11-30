import {
  canonicalizeSceneDocument,
  normalizeTextTemplateArtifact,
  TEXT_TEMPLATE_RENDERER_VERSION,
  textEffectConfigToScene,
  type TextTemplateArtifact,
} from "@clypra-studio/engine";
import type {
  EffectGenerationInput,
  GeneratedEffect,
  GeneratedTemplate,
  GeneratorValidationOptions,
  TemplateDraftArtifact,
} from "./types.js";
import { validateGeneratedEffect, validateGeneratedTemplate } from "./validation.js";
import { resolveEffectConfig } from "./effectConfig.js";

export { resolveEffectConfig } from "./effectConfig.js";

export class GenerationValidationError extends Error {
  constructor(public readonly diagnostics: import("./types.js").GeneratorDiagnostic[]) {
    super(diagnostics.map((item) => item.message).join("; "));
    this.name = "GenerationValidationError";
  }
}

export function buildEffect(input: EffectGenerationInput): GeneratedEffect {
  const config = resolveEffectConfig(input.config);
  const scene = canonicalizeSceneDocument(textEffectConfigToScene(config));
  return {
    scene,
    effect: {
      id: input.id,
      name: input.name,
      category: input.category,
      description: input.description ?? "",
      tags: input.tags ?? [],
      published: input.published ?? false,
      ...config,
      schemaVersion: 2,
      scene,
    },
  };
}

function withoutServerOwnedTemplateFields(artifact: TextTemplateArtifact): TemplateDraftArtifact {
  const { revision: _revision, previews: _previews, ...draft } = artifact;
  const metadata = { ...draft.metadata };
  delete metadata.thumbnailUrl;
  delete metadata.previewVideoUrl;
  return { ...draft, metadata } as TemplateDraftArtifact;
}

export function buildTemplate(input: unknown): GeneratedTemplate {
  const raw = input as any;
  if (Array.isArray(raw?.layers) || Array.isArray(raw?.elements) || Array.isArray(raw?.document?.layers) || Array.isArray(raw?.document?.elements)) {
    throw new Error("Legacy layers/elements template shapes are not accepted by the generator; provide v4 nodes");
  }
  return { artifact: withoutServerOwnedTemplateFields(normalizeTextTemplateArtifact(input)) };
}

export function generateEffect(input: EffectGenerationInput, options: GeneratorValidationOptions = {}): GeneratedEffect {
  const generated = buildEffect(input);
  const result = validateGeneratedEffect(input, generated, options);
  if (!result.ok) throw new GenerationValidationError(result.diagnostics);
  return generated;
}

export function generateTemplate(input: unknown, options: GeneratorValidationOptions = {}): GeneratedTemplate {
  const generated = buildTemplate(input);
  const result = validateGeneratedTemplate(generated.artifact, options);
  if (!result.ok) throw new GenerationValidationError(result.diagnostics);
  return generated;
}

/** The renderer currently requires revision at the type level, but does not read it. */
export function asRenderableTemplate(artifact: TemplateDraftArtifact): TextTemplateArtifact {
  return {
    ...artifact,
    revision: {
      revisionId: "draft",
      contentHash: "draft",
      schemaVersion: 4,
      rendererVersion: TEXT_TEMPLATE_RENDERER_VERSION,
      createdAt: new Date(0).toISOString(),
    },
  } as unknown as TextTemplateArtifact;
}
