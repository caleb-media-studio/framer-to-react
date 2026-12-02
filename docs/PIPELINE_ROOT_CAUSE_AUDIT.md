# Framer-to-React pipeline root-cause audit

**Date:** 2026-12-02
**Branch:** `investigate/pipeline-fidelity`
**Scope:** Existing compiler, raw Framer Plugin API capture, CJSON transport, synthetic generated React builds and browser smoke. Real Framer document screenshot parity was **not** available and is **not** claimed.

## Architectural contract

The compiler accepts a **raw, immutable capture** of information available through Framer's public Plugin API. CJSON uses shared dictionary keys, shape tables, interned strings and reference tokens to transport JSON values. It must never infer, flatten or otherwise change Framer semantics. ZIP compression is independent of CJSON. The compiler decodes the transport, constructs a semantic layer/component representation, writes TSX/CSS/assets/routes, and then a normal React/Vite build runs.

| Boundary | Producer → consumer | Evidence to compare | First-divergence class |
| --- | --- | --- | --- |
| 1. Framer editor API | `src/main.ts`, `src/pages.ts:discoverPages`, `src/exporter.ts:readLayer` | Enumerated pages, source properties, child counts, SDK errors | API unavailable vs exporter omitted |
| 2. Raw capture | `capturePage`, `captureSelection`, `exportProjectLibrary`, `bundleAssets` | `pages/*/design.json`, `library/*`, `assets/manifest.json`, original asset bytes | Capture, assets, completeness |
| 3. Package | `src/capture-zip.ts`, `scripts/cli.ts` | ZIP member names, file counts, bytes, SHA-256 | Archive member loss |
| 4. CJSON encode | `src/cjson.ts:packCaptureDocuments` | Source JSON values vs dictionary/reference-encoded documents | Transport encode |
| 5. CJSON decode | `src/cjson.ts:unpackCaptureDocuments`, `src/archive-integrity.ts` | First differing member / JSON Pointer; original vs decoded bytes | Transport decode |
| 6. Semantic compilation | `src/react-compiler.ts`, `src/editor-{source,nodes,components}.ts`, `src/official-layouts.ts` | Page/variant/instance identity and captured constraints | Compiler interpretation |
| 7. React generation | `src/generator.ts`, `src/preview.ts`, `src/design-tokens.ts` | Source IDs and strings → TSX props, CSS selectors, assets, routes | Emit/rewriting |
| 8. Build | Generated `tsconfig.json`, Vite config, dependencies | TypeScript diagnostics, import resolution and production bundle | Build |
| 9. Browser | `tests/browser-smoke.ts` | Direct URL, lazy route, input, history, breakpoint and runtime errors | Runtime |
| 10. Fidelity | `verification/fidelity-gate.ts` and existing `diagnostics.json` | Source coverage, rendered box/text properties and screenshots **when available** | Visual, unsupported, unverified |

The first boundary with observable divergence is the defect location. A later successful React build does not cancel an earlier source loss.

## Confirmed root causes and repairs

| First defective boundary | Reproduction and affected files | Root cause | Repair |
| --- | --- | --- | --- |
| 3: archive packaging | `tests/archive-integrity.test.ts`, `scripts/cli.ts` | ZIP loading silently omitted `preview/` and nested `node_modules/` source members, and assumed files with textual extensions always contained valid UTF-8 | Preserve every valid member during `pack → unpack`; preserve non-UTF-8 original bytes instead of decoding or dropping them |
| 1–2: layer capture | `tests/capture-boundaries.test.ts`, `src/exporter.ts` | Explicit `null` values were discarded; accessible variant metadata and getter-backed gradient fields were missing from the exporter field set | Preserve null, source-supported variant metadata and getter-backed values |
| 2: tree capture | `src/exporter.ts`, `src/pages.ts`, `src/library.ts` | Child read failures aborted sibling traversal; hard 40/10/24 layer-depth caps dropped nodes, breakpoints and asset references; the node limit was reported as truncation even when fully captured | Recover per child with diagnostics; support deeper trees; mark truncation when data was actually skipped |
| 2: library capture | `src/library.ts` | Truncated identifiers and identical vector-set names collided in archive paths | Use ID-derived and collision-resistant, deterministic folder names |
| 2: asset retrieval | `src/exporter.ts`, `src/library.ts`, `src/main.ts` | Export ignored accessible `ImageAsset.getData()` bytes and relied entirely on URL downloads | Preserve native image data and MIME types, deduplicated by source URL; use URL fetch only when native bytes are unavailable |
| 7: styling | `tests/pipeline-regressions.test.ts`, `src/preview.ts` | Whole-file class-token regex also rewrote source text and layer IDs; global `.exported-page > * {width:100%!important}` overrode exact captured widths | Rewrite only generated `className` values and CSS selectors; constrain viewport-width override to marked breakpoint roots |
| 6: positioning | `src/generator.ts` | Any all-absolute tree could be classified as an unhydrated `centerX:0%, centerY:0%` placeholder, including genuinely centered elements | Require actual zero-center sentinel values; retain real percentage center offsets |
| 6: component instances | `src/generator.ts` | First variant selected instead of explicitly primary; instance max constraints and stacking order were dropped; component recursion cap counted ordinary DOM nesting | Honor primary variant, preserve instance sizing/placement and cap actual instance expansion depth |
| 7: SVG emission | `src/generator.ts` | Inline SVG dimensions were forced to 24px for percentage and numeric source dimensions | Use the same validated CSS length conversion as ordinary layers |
| 7: JSX emission | `src/generator.ts` | Quoted source labels and literal ampersand entities were emitted into JSX quoted attributes using JSON string syntax, breaking TSX or changing values | Use JSX expression literals where entity parsing or embedded quotes would alter an attribute |

All above failures have isolated regression coverage. Source CSS/React output must remain driven by captured properties rather than screenshot-specific offsets.

## New boundary instrumentation

`src/archive-integrity.ts` provides:

- `firstArchiveDifference(before,after)`: first changed archive member and RFC 6901 JSON Pointer, including array positions, missing vs added keys and exact value differences.
- `sha256Member(value)`: binary and non-CJSON member byte fingerprints.
- `publicArchiveDifference(diff)`: stage, member, path and kind **without private source values**.

Both `scripts/cli.ts pack` and `src/capture-zip.ts` now decode the newly encoded CJSON and fail on the first mismatch **before** publishing an archive. Original input remains untouched. Existing capture `diagnostics.json`, generated `preview/source-coverage.json` and visual `verification/fidelity-gate.ts` remain the later-stage evidence sources. They cannot establish real-source parity without real captured references.

To trace a defect: compare the public SDK property → raw `design.json` → verified CJSON decode → `src/react-compiler.ts` semantic node → page/breakpoint `Component.tsx` and `component.css` → browser DOM/computed CSS → optional reference screenshot. Record the **first** missing or changed property, not merely the final visual difference.

## Validation

Validated on Node 24 with clean `npm ci`:

- `npm run typecheck`: passed
- `npm test`: **173/173 passed**, including 7 semantic, 7 capture and 4 new archive-integrity regressions
- `npm run build`: passed
- `node examples/create-archive.ts <source.zip>` and `node bin/framer-to-react.ts compile <source.zip> --out <app>`: passed on synthetic fixture with **2 routes / 4 variants**
- `npm install && npm run build` inside generated React project: passed
- `node tests/browser-smoke.ts <generated-app/dist>`: passed in Chromium: lazy routes, original component/controls, editable field, history, responsive switching and direct URLs.

### Still unverified

- Actual authenticated Framer project completeness and pixel parity across real page snapshots. The synthetic example explicitly reports fidelity as **unverified**; do not turn that into a success claim.
- Source-specific code component semantics, unpublished SVG path data, Framer-only interactions and animations where the public Plugin API does not expose complete details.
- Exact appearance, typography, layout and screenshot differences in a real project cannot be inferred from synthetic fixtures.
- Bun-specific runner validation depends on GitHub CI (Bun is not installed on Operator).

## Official public API references

- [Framer Plugin API reference](https://www.framer.com/developers/reference)
- [Working with Nodes](https://www.framer.com/developers/nodes), including `getNodesWithType`, `getChildren` and `getSelection`
- [ImageAsset.getData](https://www.framer.com/developers/reference/plugins-image-asset-get-data) and [BytesData](https://www.framer.com/developers/reference/plugins-type-bytes-data), including original bytes and MIME information
- [Framer Code Component definitions](https://www.framer.com/developers/reference/plugins-component-node)

The public Plugin API is not equivalent to Framer's private internal project JSON. Unsupported fields must be reported as unknown, not silently filled with guessed values.
