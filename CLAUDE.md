# CLAUDE.md

This file is a secondary engineering reference for Claude Code (and other coding agents) working in this repository. The authoritative entry point is `AGENTS.md`, and version/release tracking lives in `VERSIONING.md`.

## Project Overview

Markdown-to-WeChat converts Markdown into inline-styled HTML that can be pasted into the WeChat Official Account (微信公众号) editor. The WeChat editor strips external CSS, so **every generated style must be inline** — this is the core constraint driving the architecture.

The same rendering core powers three surfaces:

- Web workbench (Vue 3 SPA, deployed to GitHub Pages from `docs/`).
- Windows desktop app (Electron 42 shell around the same renderer).
- Headless CLI (`npm run render` and `npm run agent`) for automated editing and publishing workflows.

## Tech Stack

- Vue 3 (Composition API, `<script setup>`), Pinia, CodeMirror 6
- Tailwind CSS v4 with custom `@theme` tokens
- Vite (`build:web` writes `docs/` for GitHub Pages; the default build writes `dist/` for Electron; `scripts/build-offline.mjs` produces a standalone offline IIFE bundle)
- Electron 42 (context-isolated main/preload, sandboxed renderer, loopback-only dev URL check when unpackaged, real HTTP CSP via `onHeadersReceived`, single-instance lock, narrow IPC surface)
- TypeScript via `vue-tsc`; tests via Vitest; lint via Oxlint + ESLint
- `parse5` is used by the WeChat HTML gate to parse and validate generated HTML
- `tsx` runs the TypeScript CLI scripts directly

## Common Commands

```powershell
npm run dev              # development server
npm run verify           # full quality gate: type-check + lint + test + build + secret scan
npm run build:web        # build GitHub Pages output into docs/
npm run build:electron   # verify + electron-builder (NSIS + portable, x64)
npm test                 # Vitest unit & regression tests
npm run type-check       # vue-tsc
npm run lint             # oxlint + eslint
npm run format           # prettier (src/)
npm run render -- -- --input article.md --output article.html   # headless render CLI
npm run agent -- discover                                       # Agent CLI capability discovery
npm run feedback:sync    # sync feedback candidates (does not send automatically)
```

## Architecture

### Render pipeline

```text
Markdown source
-> src/utils/markdownRenderer.ts   (hand-written parser, no markdown library)
-> src/utils/themeComponents.ts    (componentized cover/TOC/heading/quote/list/table/image/end-mark)
-> src/utils/wechatHtml.ts         (leafify + compliance gate)
-> fragment HTML / full document / JSON / review
```

`src/services/wechatRenderer.ts` is the shared entry used by the web workbench, `scripts/render-wechat.ts`, and `src/agent/render.ts`. It resolves `RenderWechatOptions` against the 12 style presets and returns HTML, gate issues, and the resolved options.

Key renderer behaviors:

- Links become superscript footnote references in `wechat` profile; a `参考链接` appendix is appended with real URLs (`generic` profile preserves inline links).
- Images are wrapped in `<figure>` with optional `<figcaption>`; `renwen` / `shuye` / `duizhao` support automatic 1/2/3 photo grouping; unsafe sources (e.g. `javascript:`) stay literal.
- Code blocks use manual regex-based highlighting with per-language keyword lists and optional Mac-style chrome / line numbers.
- Tables, H1–H4 headings, blockquotes (with nesting), lists, task lists, horizontal rules, callouts (`::: lead/note/signature`) and footnotes are supported.
- The final HTML is converted to `span leaf` spans (in `wechat` profile) and validated by `wechatHtml.ts`: allowed tags/attributes only, inline styles only, safe image sources (`http(s)` or restricted `data:image`), no script/event handlers.

### Theme system

- `src/config/designThemes.ts` defines 12 design languages (`qiuhe`, `zhujian`, `songyan`, `yuebai`, `qingdai`, `zhuzhi`, `haitang`, `shupian`, `liujin`, `renwen`, `shuye`, `duizhao`).
- `src/config/themePresets.ts` (re-exported by `src/stores/settings.ts`) defines `STYLE_PRESETS` for all 12 themes, plus typography, color, heading/quote/bold/underline modes, and component overrides.
- `src/config/themes.ts` holds the base magazine theme and code themes (`paper` / `light` / `dark`).
- The web UI lets users override components independently of the selected theme; the CLI exposes the stable subset (theme, code theme, typography, core colors, TOC/end-mark toggles).

### State management (Pinia)

- `editor.ts` — active Markdown content and save-state label (persisted to `localStorage`).
- `drafts.ts` — multi-draft list, restore, sorting, and legacy migration.
- `settings.ts` — typography, colors, modes, and component overrides (all persisted).
- `theme.ts` — merges the magazine base + settings into the `ThemeBase` consumed by the renderer.
- `ui.ts` — modals, toasts, settings panel, breakpoint.

### AI formatting

- Browser builds require a user-provided MiMo key for the current session; Electron reads `MIMO_API_KEY` from the main process and proxies requests over a narrow IPC bridge.
- Formatting is transactional: the editor changes only after a complete response, and the last result can be undone while the document is unchanged.
- Never introduce a `VITE_*` secret: Vite variables are public bundle data. `npm run check:secrets` scans source, scripts, root Markdown docs, and build outputs for credentials and personal absolute paths.

### Feedback

- The public web app submits a structured feedback form through FormSubmit HTTPS; Electron keeps a restricted and rate-limited IPC mailto fallback.
- `scripts/feedback-inbox.ts` only generates `needs_review` candidates and fenced forwarding drafts — it validates external message IDs, writes atomically with random temp files, and never executes feedback content.

### CLI & Shared Security Guards

- Single-file entry: `scripts/render-wechat.ts`; formats `fragment` / `document` / `json` / `review`, plus `--capabilities` and `--embed-images` (bounded 8 MiB input/stdin, never overwrites `--output` on failed HTML validation).
- Agent job entry: `scripts/agent-render.ts` (`discover`, `validate`, `render`, `attach-image`), sharing `src/agent/contract.ts` and `src/agent/render.ts`.
- Shared CLI guards live in `scripts/lib/path-guard.ts` (strict local path checks, Windows reserved device names including `CONIN$`/`CONOUT$`/`COM¹–³`/`LPT¹–³`, full ancestor symlink/NTFS Junction traversal checks, lexical + `realpath` root containment) and `scripts/lib/image-guard.ts` (strict PNG/JPEG/static WebP/GIF container and dimension/pixel caps).
- Exit codes for `render-wechat.ts`: `0` compliant success, `1` input/run error, `2` output failed the WeChat gate.
- Full CLI contracts live in `--help`, `AGENT_CONTROL.md`, and `人文排版.md`.

## Styling conventions

- App UI uses Tailwind CSS v4 utility classes; design tokens live in `src/styles/main.css` under `@theme`.
- Rendered preview HTML must use inline styles only — never add class names or `id` to `renderMarkdown` output.
- The rendered output may not use `<div>`, classes, or ids; `wechatHtml.ts` is the enforcement point.

## Important notes

- `vite.config.ts` sets `base: './'` and injects loopback-only HMR `ws://` CSP exclusively during `vite dev` (`apply: 'serve'`); production `index.html` and offline builds never include wildcard `ws:`/`wss:`.
- `build:web` writes to `docs/` for GitHub Pages. `docs/` is a committed deliverable, not disposable build junk.
- `tsconfig.app.json` enables `noUncheckedIndexedAccess` for extra safety.
- All `localStorage` keys are prefixed with `wechat-md-`.
- `AGENTS.md` and `VERSIONING.md` are the source of truth for project state and release decisions; do not treat `CLAUDE.md` as a project status document.
