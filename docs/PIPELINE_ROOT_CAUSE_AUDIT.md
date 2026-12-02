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
- `npm test`: **176/176 passed**, including 10 semantic, 7 capture and 4 new archive-integrity regressions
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

## Real captured project: GrydBase source archive (read-only validation)

The Operator workspace contains a December 1 GrydBase Framer CJSON capture. Two local copies have the same CJSON and reference-table SHA-256. This is a **real source archive**, not a synthetic fixture. Its contents have not been uploaded to GitHub or embedded in the public regression suite.

- The current CLI decoded the capture and generated **165 routes and 493 responsive variants**.
- It reported **401 capture diagnostics**, primarily 165 editor-text and 165 editor-node authoritative-coverage review findings, 64 missing component-definition review findings, and one truncation finding. Capture text/node coverage is 0/165 authoritative sidecar routes, not proof that ordinary text or nodes are wholly absent.
- Original asset manifest reports 40/40 assets marked bundled. Source authenticity and pixel parity remain unverified.
- The initial generated React application **failed TypeScript checking with 18 errors in 10 files**. This was the first proven build-stage defect after a successful CJSON/semantic compilation, not a compression failure.
- **9 TS7006 errors** originated in 4 Framer-authored source code components with unannotated callback parameters. Their bytes are preserved exactly. The generated `tsconfig.json` retains `strict: true` but explicitly sets `noImplicitAny: false` when original code components are included, and emits `typecheck-policy.json` documenting this tradeoff. Because this is one generated TypeScript project, the flag applies across its modules; all other strict checks remain enabled. Real-source code should eventually receive explicit parameter types to restore full strictness.
- **9 TS2326 errors** were created at the TSX generation boundary. Fresh object literals spread into JSX code components caused nested excess-property type errors for valid captured data rows containing Framer-origin IDs. The generator now creates a typed, non-fresh local `sourceControls` binding inside its emitted JSX, preserving every captured source field and allowing TypeScript structural compatibility checks, rather than deleting keys or casting to `any`.
- Regression coverage in `tests/pipeline-regressions.test.ts` verifies control preservation and the transparent source-typecheck policy.

**Compiler first-divergence classification:** The 18 failures came from the imported source-code compatibility boundary and fresh JSX-props generation boundary. They were distinct from the 401 pre-existing capture-completeness findings. The repairs are generic, not GrydBase-specific.

The real project build is a separate validation checkpoint; it does not automatically establish any Framer-to-React visual fidelity.

### Real-project regression validation after the compiler fixes

The revised generator now emits string/number/boolean **literal type assertions on control leaves**, but keeps containing arrays mutable and preserves every captured key, including nested source IDs. This is necessary for typed code components with discriminated props such as `previewState: "one" | "multiple" | "empty"` and ordinary mutable `Point[]`. Using `as const` on entire controls would create readonly arrays and cause a different type error. Using `any` or dropping IDs would hide the error or discard source data.

A new regression invokes the real TypeScript semantic checker against generated controls and a mock component contract, asserting compatibility with mutable arrays and string-literal union props. This catches errors that TSX parsing or `transpileModule` alone cannot.

The archived 165-route/493-variant CJSON file was decoded a second time with these fixes, generating a fresh React application in a temporary directory. It **successfully passed TypeScript and the Vite production build**, whereas the original unpatched generation produced 18 TypeScript errors and the first partial repair widened literal strings and produced 387 errors. These are root-cause compiler behavior differences, not source archive mutations.

A Chromium smoke test against four actual website routes at desktop 1200px and mobile 390px produced **8/8 successful route/viewport checks**, with no browser exceptions or broken images observed in that sample. It was a runtime check, not an independent Framer visual screenshot comparison.

The generic `scripts/smoke-generated-routes.ts` tool accepts a generated `dist/` directory and `source-coverage.json`, checks arbitrary captured routes at specified viewport widths and logs aggregated counts instead of raw project contents. It explicitly distinguishes authoring-only `/_design-pages/` routes from published site routes. `--include-design-pages` can test those separately; excluded counts are always disclosed. Any browser errors are attributed to the runtime stage, not CJSON.

The full production build warned about one or more JavaScript chunks exceeding 500 kB. This is a performance follow-up, not a TypeScript/build failure. Source completeness and pixel parity remain unresolved until a fresh authoritative editor capture and independent source screenshot comparisons are available.

### Reusable generated-project browser check

Run after creating and building a generated React project, with no access to the private original Framer editor required:

```sh
node scripts/smoke-generated-routes.ts /path/to/generated-app/dist /path/to/generated-app/source-coverage.json --max-routes=20 --widths=1200,390
```

Omit `--max-routes` to check every published site route. The tool checks HTTP success, nonempty rendered source-node markup, browser exceptions, and broken images. By default it explicitly counts/excludes `/_design-pages/` authoring boards, which are not published pages; `--include-design-pages` tests those separately. It prints aggregate failures by route index without page content or route names unless `--show-paths` is intentionally specified for private local debugging. It does **not** establish pixel similarity with the Framer editor.

### Full published-route browser sweep

After the real application passed TypeScript and Vite, the reusable browser gate was run against the complete archived `source-coverage.json` route inventory at **1200 px and 390 px**, not a handpicked subset:

- 165 total captured routes
- 1 Framer design-board/authoring route counted and intentionally excluded from public-site checks
- **164 published routes checked at each of two viewport widths**
- **328 / 328 rendered successfully**
- **0 browser exceptions, 0 broken images, 0 route-load failures**

These checks prove the generated production application loads and renders source-node markup across its complete web-route inventory on two viewport widths. They **do not measure source-versus-target geometry, typography, interactions beyond loading, or Framer pixel fidelity**. The 401 original-capture completeness findings remain unchanged because they are part of the archived source.
