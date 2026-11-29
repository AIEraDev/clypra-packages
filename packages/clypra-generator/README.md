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
