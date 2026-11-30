import { defaultConfig, type TextEffectConfig } from "@clypra-studio/engine";

/**
 * Resolve the generator's authoring shorthand into the complete Studio
 * config consumed by the engine. Nested arrays are copied so a caller cannot
 * mutate the shared engine defaults through a generated effect.
 */
export function resolveEffectConfig(input: Partial<TextEffectConfig>): TextEffectConfig {
  const glowLayers = input.glowLayers === undefined
    ? defaultConfig.glowLayers.map((layer) => ({ ...layer }))
    : input.glowLayers.map((layer, index) => ({
        ...(defaultConfig.glowLayers[index] ?? defaultConfig.glowLayers[0]),
        ...layer,
      }));

  return {
    ...defaultConfig,
    ...input,
    fillGradientStops: input.fillGradientStops?.map((stop) => ({ ...stop })) ?? defaultConfig.fillGradientStops.map((stop) => ({ ...stop })),
    charFillColors: input.charFillColors?.slice(),
    glowLayers,
  };
}
