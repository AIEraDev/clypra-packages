# @clypra-studio/generator

Stage A generator core for Clypra text effects and v4 text templates.

It canonicalizes input with the engine, validates engine structural rules plus
the generator/API-equivalent checks, renders three preview frames, and writes
upload-ready JSON/PNG bundles. It deliberately does not upload or publish.

```ts
import { generateTemplate, renderPreviewFrames } from "@clypra-studio/generator";

const generated = generateTemplate(input);
const preview = renderPreviewFrames(generated);
```

Headless preview rendering needs a Canvas implementation such as
`@napi-rs/canvas`.

Preview rendering registers the editor's approved Poppins, Inter, Montserrat,
Outfit and Fira Code font files before drawing. The editor's `Inter Variable`,
`Montserrat Variable` and `Outfit Variable` names are registered as aliases.
If a requested family is not registered, rendering fails with
`PREVIEW_FONT_NOT_REGISTERED` instead of silently falling back to a system
font. Set `CLYPRA_PREVIEW_FONT_DIR` to use an approved replacement font set.

## Studio capability coverage

Effect input accepts a partial `TextEffectConfig`; the generator resolves it
over the engine's `defaultConfig` before building the canonical scene. This
keeps shorthand inputs safe while preserving the full Studio surface:

- text layout and font controls, including weight, italic, size, spacing,
  line-height, alignment, wrapping and auto-fit;
- solid, linear, radial, pattern and per-character fills;
- pattern fills support all Studio textures: chalk, noise/sand grain, grunge,
  carbon, stripes, film, brushed metal, marble, halftone and paper;
- stroke position, joins, blur, single/double/neon modes, secondary colour and
  fade range;
- three glow layers, drop/inner shadow, bevel/extrusion perspective and edge
  treatment, multi-stack offsets/colours, and bounding-panel styling.

Use `packages/clypra-generator/examples/advanced-feature-showcase.json` as a
strict-valid reference when adding new generated effects. It is an example,
not a catalog record, and remains unpublished. For texture-first designs,
see `packages/clypra-generator/examples/pattern-showcase.json`.
