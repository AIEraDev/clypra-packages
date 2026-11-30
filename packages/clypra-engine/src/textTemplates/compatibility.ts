import { TEXT_TEMPLATE_RENDERER_VERSION, type TextTemplateArtifact } from "./contract.js";

function versionParts(version: string): number[] {
  return version.split(".").map((part) => Number.parseInt(part, 10)).map((part) => Number.isFinite(part) ? part : 0);
}

export function isTextTemplateRendererVersionNewer(required: string, current = TEXT_TEMPLATE_RENDERER_VERSION): boolean {
  const requiredParts = versionParts(required);
  const currentParts = versionParts(current);
  for (let index = 0; index < Math.max(requiredParts.length, currentParts.length); index += 1) {
    const requiredPart = requiredParts[index] ?? 0;
    const currentPart = currentParts[index] ?? 0;
    if (requiredPart !== currentPart) return requiredPart > currentPart;
  }
  return false;
}

export function assertCompatibleTextTemplateRenderer(artifact: TextTemplateArtifact, current = TEXT_TEMPLATE_RENDERER_VERSION): void {
  const required = artifact.revision?.rendererVersion;
  if (required && isTextTemplateRendererVersionNewer(required, current)) {
    throw new Error(`Text template requires renderer ${required}, but this engine supports ${current}`);
  }
}
