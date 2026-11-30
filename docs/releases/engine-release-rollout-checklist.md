# Engine release rollout checklist

Status: release preparation, 2026-11-30

This checklist covers the engine release, the editor/API/Studio candidate run,
and the staged catalog rollout. It is deliberately separate from the content
publisher: no step here publishes effects, templates, or captions.

## Release blockers found during preparation

- npm currently reports `@clypra-studio/engine@2.0.0` as `latest`.
- The checked-out package metadata and the `@clypra-studio/engine@2.0.0` git
  tag both report package version `1.10.2`.
- The two pending Changesets resolve from package version `1.10.2` to
  `1.11.0` (minor: multi-target controls plus opacity behavior fix). They do
  not resolve to `2.1.0`.
- The packages repository has no `.github/workflows` publisher. The engine
  package also contains a `semantic-release` configuration, while the
  monorepo exposes Changesets scripts. Choose one release authority before
  creating a version commit; do not run both.
- The caption restore must land before the candidate is packed. Confirm that
  the final engine commit contains the caption source, the `./captions` export,
  and `src/captions/index.ts` in the tsup entry list.

## 1. Choose and record the release authority

- [ ] Decide whether this release is versioned/published by Changesets or
  semantic-release.
- [ ] If using Changesets, run `pnpm changeset status` and record the intended
  starting version and resulting version in the release issue.
- [ ] If the intended version is `2.1.0`, first reconcile the package metadata,
  git tag, and npm history. Do not relabel the current Changesets result as
  `2.1.0` without a deliberate version change.
- [ ] Assign the npm publisher and verify npm 2FA/provenance permissions.
- [ ] Prefer a protected, reviewed CI publisher. If publishing manually for
  this release, record the operator and terminal session, and never commit an
  npm token.

## 2. Merge order and version package

- [ ] Merge the caption-engine source restore PR.
- [ ] Merge packages PR #3 (multi-target controls).
- [ ] Merge engine PR #5 (opacity behavior fix) with its patch Changeset.
- [ ] Run the selected versioning tool once. Review the generated package
  version, changelog, lockfile and Changeset removal before merging the version
  commit/PR.
- [ ] Confirm the engine renderer compatibility version and the API's revision
  stamping behavior after versioning.
- [ ] Update editor, API and Studio to consume the published candidate rather
  than a sibling source alias for release builds.
- [ ] After the new engine is published, update the editor dependency to the
  intended range and remove the duplicate editor-side version comparator.

## 3. Candidate package gate

From `packages/clypra-engine`:

```sh
pnpm build
npm pack --dry-run
```

- [ ] The package contains only the intended `dist` files and package metadata.
- [ ] `dist/captions/index.js`, `.cjs` and declarations are present.
- [ ] `package.json` exports `.`, `./captions`, `./rendering`, `./contract`,
  and the existing effect/transition subpaths.
- [ ] The candidate is published under the `next` tag, never `latest`.
- [ ] Install the candidate by exact version in the editor, API and Studio;
  do not use a local workspace link in this run.
- [ ] Record the candidate version, tarball checksum and `npm view` output.

## 4. Candidate verification

- [ ] Run engine typecheck, focused opacity tests, full engine tests and the
  two performance-budget tests against clean `main` for a baseline.
- [ ] Run editor contract suites, including
  `src/features/text-effects/`, `src/features/text-templates/` and
  `textEditPreviewCycle.test.ts`.
- [ ] Run the dev editor against local/staging API only.
- [ ] Verify effects on short, long and multiline text, undo/redo, save/reload
  and export.
- [ ] Verify the three templates at 2s, 5s and 12s, every control, max-length
  text and long text. Confirm split animation/keyframes and protected timing.
- [ ] Verify captions after the new editor build: model download, generation,
  cancel, tab switching, save/reload/export, all 12 styles and active-word
  highlighting over bright, dark and busy footage.
- [ ] Run Whisper must-have fixtures: Nigerian English and silence. Record WER,
  timestamp drift, onset thresholds and machine-readable reports.
- [ ] Confirm no audio or transcript leaves the device.
- [ ] Verify the 1.7.6 build separately: effects work, 1.5.0 templates work,
  and captions retain their documented fallback behavior. Do not publish
  captions until the new editor is available to users.

## 5. Font and render-path gates

- [ ] Generate the validator font catalog from the same bundled font manifest
  used by the editor and worker.
- [ ] Register the same font files in editor preview, worker rasterizer,
  native preview and export.
- [ ] Confirm Poppins exposes weights 400, 700 and 900. The generator now
  aliases `Poppins-Black.ttf` into the canonical `Poppins` family and has a
  regression test for this.
- [ ] Render a Poppins 900 title at native resolution and compare editor,
  worker, native and export output.
- [ ] Run the fill-opacity probe: a 50% shape over white must be approximately
  a 50% mix in every path. Check panel, shadow, glow, stroke and media opacity.
- [ ] Regenerate thumbnails, filmstrips and caption sheets only after the
  candidate engine and font set are fixed.

## 6. Approved content manifest

The manifest is review evidence, not an upload credential store. Each entry is
the exact bundle that was inspected.

```json
{
  "release": "2026-12-04",
  "engineVersion": "<candidate-or-final-version>",
  "editorVersion": "<minimum-editor-version>",
  "items": [
    {
      "id": "neon-cyan-tube",
      "kind": "effect",
      "category": "neon",
      "bundlePath": "batch-1-bundles/neon-cyan-tube",
      "sha256": "<sha256 of the delivered bundle>",
      "rendererVersion": "1.4.0",
      "reviewStatus": "approved",
      "published": false
    }
  ]
}
```

- [ ] Every id is unique and every hash is computed after the final render.
- [ ] Effects are staged in batches of about 10, all with `published: false`.
- [ ] Templates remain single-target and renderer-compatible with 1.7.6.
- [ ] Captions remain withheld until the Dec 4 editor release, unless the API
  gains a minimum-editor-version/catalog filter.
- [ ] Check whether the API can withdraw/unpublish effects, templates and
  captions. Record the behavior before the first publish.

## 7. Publish and monitor

- [ ] Stage the approved manifest in the dev environment and inspect it in
  Studio and the dev editor.
- [ ] Publish effects first, then templates, in separate reviewed batches.
- [ ] Publish captions only after the new editor is available.
- [ ] Keep the existing publisher dry-run default and require an explicit
  apply flag.
- [ ] Add or verify telemetry counters for template compile errors, unregistered
  fonts and caption-generation failures.
- [ ] Add release notes stating that template shapes and transparency now render
  at their authored opacity, changing existing output where `fillOpacity` was
  previously applied twice.
- [ ] Attach the final evidence table: item, version, hash, pass/fail,
  screenshot/filmstrip, test report and session identifier.
