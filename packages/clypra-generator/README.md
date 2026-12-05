# @clypra-studio/generator

Stage A generator core for Clypra text effects, v4 text templates, text animations, and media animations.

It canonicalizes input with the engine, validates engine structural rules plus
the generator/API-equivalent checks, renders three preview frames, and writes
upload-ready JSON/PNG bundles. It deliberately does not upload or publish.

```ts
import { generateTemplate, renderPreviewFrames } from "@clypra-studio/generator";

const generated = generateTemplate(input);
const preview = renderPreviewFrames(generated);
```

## CLI workflow

Build the package from the monorepo root, then validate or bundle an input file:

```bash
pnpm --filter @clypra-studio/generator build

node packages/clypra-generator/dist/cli.js validate ./input.json \
  --kind effect

node packages/clypra-generator/dist/cli.js bundle ./input.json \
  --kind template \
  --out /absolute/path/to/bundle \
  --frames start,mid,end \
  --filmstrip
```

The CLI accepts `effect`, `template`, `text-animation`, and `media-animation` inputs. Effect and template bundles include the canonical JSON payload, preview frames, and a report; template bundles can also include a motion filmstrip. Animation bundles contain the validated animation manifest and report rather than raster previews.

The generator is intentionally publication-free. After review, use the manifest-driven workflow in [`clypra-studio/docs/catalog-workflow.md`](https://github.com/AIEraDev/clypra-studio/blob/main/docs/catalog-workflow.md) to stage and publish catalog assets. Keep generated bundles and credentials outside Git.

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
