import type {
  SceneDocument,
  TextEffectConfig,
  TextTemplateArtifact,
} from "@clypra-studio/engine";

export type GeneratorDiagnosticSeverity = "error" | "warning";

export interface GeneratorDiagnostic {
  severity: GeneratorDiagnosticSeverity;
  code: string;
  message: string;
  path?: string;
}

export interface FontCatalogEntry {
  family: string;
  weights?: Iterable<number>;
}

export interface ValidationResult<T> {
  ok: boolean;
  value?: T;
  diagnostics: GeneratorDiagnostic[];
}

export interface EffectGenerationInput {
  id: string;
  name: string;
  category: string;
  description?: string;
  tags?: string[];
  published?: boolean;
  /** Partial Studio config; omitted fields are filled from the engine defaults. */
  config: Partial<TextEffectConfig>;
}

export interface GeneratedEffect {
  effect: Record<string, unknown>;
  scene: SceneDocument;
}

/** The API upload form intentionally omits server-owned revision metadata. */
export type TemplateDraftArtifact = Omit<TextTemplateArtifact, "revision" | "previews"> & {
  revision?: never;
  previews?: never;
};

export interface GeneratedTemplate {
  artifact: TemplateDraftArtifact;
}

export interface GeneratorValidationOptions {
  /** If supplied, font names and (when declared) weights are checked against this catalog. */
  fontCatalog?: Iterable<string | FontCatalogEntry>;
  /** Unknown fonts are errors instead of warnings. */
  strictFontCatalog?: boolean;
  /** Permit the admin-only caption category for server-side generation. */
  allowAdminCategory?: boolean;
}

export interface PreviewFrame {
  index: number;
  time: number;
  png: Uint8Array;
}

export interface PreviewResult {
  frames: PreviewFrame[];
  diagnostics: GeneratorDiagnostic[];
}

export interface MotionFilmstripResult extends PreviewResult {
  deterministic: boolean;
  duplicateDiagnostics: GeneratorDiagnostic[];
}

export interface BundleWriteResult {
  files: string[];
  reportPath: string;
}

export interface BundleWriteOptions {
  fontCatalogStatus?: string;
  diagnostics?: GeneratorDiagnostic[];
  filmstrip?: MotionFilmstripResult;
}
