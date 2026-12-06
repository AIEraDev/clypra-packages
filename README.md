# Clypra Packages

Monorepo housing the shared engines, runtime, renderer contracts, UI primitives, and catalog generator powering the [Clypra](https://github.com/AIEraDev/clypra) video editor and [Clypra Studio](https://github.com/AIEraDev/clypra-studio).

## Packages

| Package | Version | Description |
| :--- | :--- | :--- |
| [`@clypra-studio/engine`](./packages/clypra-engine) | `2.3.0` | GPU-accelerated video, text, caption, transition, and video-effect engine |
| [`@clypra-studio/runtime`](./packages/runtime) | `0.2.4` | Shared execution graph, render planner, resource state, and telemetry pipeline |
| [`@clypra-studio/types`](./packages/types) | `0.6.2` | Central type definitions and contracts across Clypra subsystems |
| [`@clypra-studio/ui`](./packages/ui) | `0.3.4` | Shared UI controls, preview canvas, and keyframe editors |
| [`@clypra-studio/shaders`](./packages/shaders) | `0.2.1` | Reusable GLSL shader library for video transformations and noise |
| [`@clypra-studio/native-render-wasm`](./packages/native-render-wasm) | `0.3.3` | In-browser WebAssembly compositor core |
| [`@clypra-studio/feature-providers`](./packages/feature-providers) | `0.1.2` | Chroma key, body segmentation, and feature providers |
| [`@clypra-studio/generator`](./packages/clypra-generator) | `0.1.2` | Strict validator, preview renderer, and bundle writer for effects, templates, and animations |
| [`@clypra/ui-color-picker`](./packages/ui-color-picker) | `0.2.2` | Professional color picker with Floating UI positioning and color harmonies |

## Development

```bash
# Install all dependencies
pnpm install

# Build all packages
pnpm build

# Run unit tests across all packages
pnpm test

# Typecheck all packages
pnpm typecheck
```

## Catalog generator

`@clypra-studio/generator` creates upload-ready bundles but deliberately does not publish them. It validates editor-compatible payloads, checks the bundled font catalog, renders effect/template previews, and can generate template filmstrips.

```bash
pnpm --filter @clypra-studio/generator build

# Validate an effect or v4 template
node packages/clypra-generator/dist/cli.js validate ./input.json --kind effect
node packages/clypra-generator/dist/cli.js validate ./input.json --kind template

# Render an upload-ready bundle
node packages/clypra-generator/dist/cli.js bundle ./input.json \
  --kind template \
  --out /absolute/path/to/bundle \
  --frames start,mid,end \
  --filmstrip
```

Animation inputs use `--kind text-animation` or `--kind media-animation`. Publishing remains a deliberate Studio/API operation; keep generated bundles and credentials outside Git.
