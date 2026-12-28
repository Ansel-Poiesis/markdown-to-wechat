# Versioning

This file is the version-management entry for `markdown-to-wechat`.

## Canonical Sources

- Source: this repository, `main`, with `origin` at `https://github.com/Ansel-Poiesis/markdown-to-wechat.git`.
- Local development checkout: repository root (maintained outside versioned release archives).
- Product records, releases and candidates: local release archive outside this repository (`markdown-to-wechat-release`).

## Current State

| Line | Version | Evidence | Status |
| --- | --- | --- | --- |
| Local source candidate | 2.2.0-rc.3 | Round 2 hardening & alignment | Local source candidate (12 themes, Electron 42 zero-trust, clean offline build, unified CLI guards) |
| Previous local candidate | 2.2.0-rc.2 | TASK-6014 | Windows portable candidate and local web preview |
| Source release line | 2.1.1 | merged to `main` on 2026-09-29 | Source-only minor version; no Release/Pages/desktop artifacts |
| Desktop release line | 2.1.0 | GitHub Release and Products `RELEASES.md` | Installer, portable and SHA-256 manifest |
| Historical desktop releases | 2.0.1 / 2.0.0 | Products `archive/<version>` and GitHub Releases | Retained for recovery |

### 2026-12-28　2.2.0-rc.3 安全加固、洁净离线包与 CLI 统一候选

- **Windows 路径与图像容器安全基线统一**：新增 `scripts/lib/path-guard.ts` 与 `scripts/lib/image-guard.ts`，在 `agent-render.ts`、`embed-local-images.ts`、`render-wechat.ts` 统一落地混合斜杠 UNC/URL/ADS/Windows 保留设备名（含 `CONIN$`/`CONOUT$`/`COM¹–³`/`LPT¹–³`）拦截、全级祖先符号链接与 NTFS Junction 遍历检查、`inputPath` 目录内约束（跨目录须显式 CLI `--allow-external-input` 授权）、`attach-image` 复用已验哈希 `request.json` 消除 TOCTOU，以及严格 PNG/JPEG/静态 WebP/GIF 容器与像素上限校验。
- **渲染与嵌图鲁棒性修复**：`render-wechat.ts` 在 HTML 门禁失败且非 `json`/`review` 格式时不再覆写已有 `--output` 文件，输入/stdin 均受 8 MiB 流式上限保护，`json`/`review` 运行错误返回结构化 JSON 信封；`embed-local-images.ts` 补齐 `decodeURIComponent` 错误包裹、循环读满（防 partial read）、`canonical` 路径内存去重缓存与 36 MiB HTML 体积上限。
- **Electron 42 零信任与真实 HTTP CSP**：`electron/main.cjs` 在打包态严格忽略 `VITE_DEV_SERVER_URL`、开发态仅放行本机回环 `http:`，新增单实例锁、`setPermissionCheckHandler(() => false)`、`web-contents-created` 全局兜底（外链收紧为仅 `https:`）、`onHeadersReceived` 真实 HTTP CSP 响应头与 `feedback:open-email` 5 秒冷却节流；`index.html` 与 `vite.config.ts` 分离生产/开发 CSP，替换 emoji 图标为几何 SVG，统一页面标题。
- **洁净离线包与反馈/密钥门禁**：`scripts/build-offline.mjs` 在构建时静态化异步组件、隔离环境变量并置空 `VITE_FEEDBACK_ENDPOINT`，彻底消除 7 条 `[EMPTY_IMPORT_META]` 告警且不夹带 `.env.production` 个人端点；`scripts/feedback-inbox*.ts` 校验外部 `message_id`、随机原子写盘（先写 `outbox` 再写 `tasks`）并对用户反馈加围栏前缀隔离；`scripts/check-secrets.mjs` 纳入 `scripts/` 与根 `*.md`，增补高危凭据与本机个人绝对路径检测。
- **Agent / Render 协议与根目录文档同步**：`discoverAgentCapabilities()` 补充全部 12 套主题的 `typography` / `layout` / `autoTocAt` 元数据，`agent-render.ts` 自动产出 `review.json`；同步更新根目录 6 份文档至 12 套主题与 `2.2.0-rc.3`，清零个人绝对路径与失效旧路径。未修改 `docs/` 与 `release-notes/2.1.0.md`，未对外发布。

### 2026-12-26　2.2.0-rc.2 本机试排

- 增加[书页和对照](人文排版.md)两套主题。可区分整行短句、句内强调、引文、段组与场景停顿。网页与命令行、Agent 任务和 PowerShell 包装入口共用主题标识。原十套保留。
- 本机 Windows x64 便携候选（`candidates/2.2.0-rc.2`）使用独立草稿目录，未签名；离线单页构建产物置于隔离运行目录。未更新公开版本。
- 类型检查、两项 lint、保密扫描、38 个文件的 338 个测试通过。离线脚本构建沿用上一版的 import.meta 提示，已在本机独立打开并切换十二套中的两套新主题。便携包验证了两篇原稿的字号、实际字体、移图、撤销和重载。微信后台和真机尚未核对。

### 2026-12-26 · 2.2.0-rc.1 本地长文排版候选

TASK-6003 衔接 TASK-5986。沿用本地工作版及 2.1.1 上的未发布维护补丁，基线 2bfca56。当前目录保留此前各轮改动，本次没有创建远端版本、提交、标签或修改已部署产物。原 Poiesis 工程记录目录在工作区迁移后未找到，现行工程记录在本文件和 Player Todo。版本号以 package.json 与 package-lock.json 根项为准。

- 微信排版新增第十套「人文」主题。左栏调整图位可移、拆、合、撤销，预览跟随。长图像编码保留在底稿。编辑器图片解码允许本地 blob 图片。渲染 CLI 与 PowerShell 包装入口提供能力列表、图文校样和原件嵌入。操作见 [人文排版](人文排版.md)。
- 交付位置为本地独立便携候选归档（`candidates/2.2.0-rc.1`）。仅本机 Windows x64，产品名和草稿目录与旧客户端隔离，未签名。打包使用隔离目录下的 Vite dist、正式主入口和 preload；仅 portable，ID com.mingchuan.markdown-wechat.candidate。Electron 42.7.0，Electron Builder 26.15.3。离线网页另置于隔离运行目录。旧启动脚本使用旧 docs。
- 类型检查、双 lint、37 个测试文件共 326 项、保密扫描和构建通过。验证了便携程序自解压后的运行时和 app.asar 存在，另从包内的应用打开两个实稿，测试切换、读入、移图、拆合、撤销和预览。电子版工作稿载入 6 幅及 4 幅图。离线单脚本构建的 Vite 预载帮助文件有 import.meta 提示，已在 file 页面实开并切换十套中的人文主题。
- 本机静态检查与实际微信粘贴分开判断。尚未在公众号后台实贴。未替换 2.1.0 产品，未发布网站或安装包。正式分发另需核实干净源码与提交、CI、全量客户端启动、微信后台实贴和授权。

### 2026-12-05 local maintenance patch

Round 2 builds on the uncommitted Round 1 work at `2bfca56`. Source version
`2.1.1` now serializes cross-tab draft updates with Web Locks, retains the
v1 recovery key and legacy draft array, and checks HTML safety before preview,
copy, or export. The next release decision requires Ansel's approval. The
desktop release line remains `2.1.0`.

### 2.1.1 source-only minor version (2026-09-29)

Authorized by the user as a small-version commit/push. Scope: project-wide walkthrough (four user paths with screenshots, connectivity checks, system decomposition), UI polish (theme-card active state, typography reset command, copy toast guidance, header stats contrast, mobile nav labels), a stale skill-path fix in `CLAUDE.md`, and the WeChat regression long-form fixture imported from the open `maintenance-202609` branch (PR #7 itself remains open and conflicting; its doc changes are superseded by `main`). `verify` passed before and after (0 lint warnings, 256 tests, secret scan clean). No GitHub Release, Pages rebuild, desktop packaging, PR closure, 2FA or scheduling change: those remain user-gated. Project-archive record: Poiesis `版本状态.md` and qc report `04-全局核验与小版本迭代-20260929`.

The 2.1.0 release rebuilds tracked `docs/` from the release source. GitHub Pages serves `main:/docs`; a release claim requires the deployed commit and online asset hashes, recorded in the Release manifest and Products release record. Source merge and deployment completion are separate states. The former 2.0.1 web build (`25bdac5`, included by tag commit `e07e866`) remains recoverable in Git and the historical Products snapshot.

### 2026-11-06 local web maintenance patch

TASK-54 AC2/AC4 continues source version `2.1.1` on a local branch: 44px mobile navigation and header actions, visible active navigation, a named mobile overflow disclosure, and a nine-theme CDP viewport regression baseline. Evidence and comparison notes: [2026-11-06 baseline](design/2026-11-06/README.md). This is an unpublished source patch; no push, Pages build/deployment, desktop packaging, Products promotion, or version bump is included. Electron remains frozen.

TASK-54 AC3 separates the CodeMirror state/view engine from the async editor pane using the existing Rolldown output grouping. The largest editor chunk falls from 627,814 to 383,133 bytes; the separate core is 245,076 bytes, with no warning-threshold increase. Total JavaScript changes by +425 bytes. Build comparison and browser editing verification: [editor chunk evidence](design/2026-11-06-editor-chunks/README.md). The same unpublished-source boundary applies.

## 2.1.0 release

Authorized by the user on 2026-09-27. Player Todo `TASK-44` tracks verification, the protected release PR, Windows artifacts, Pages deployment and Products promotion. [Release notes](release-notes/2.1.0.md) describe the shipped behavior. The sections below retain the pre-release audit/candidate snapshots; their unreleased status describes those earlier checkpoints, not the current release line.

## 2026-09-27 audit snapshot

- Remote and local `main`: `11825751a63fecc4eadd3c1ebdce83acf4124eba`; `git fsck --full` passed.
- PR #7 (`maintenance-202609@0e1ee42`) remains OPEN, CLEAN, with `verify` SUCCESS. It has not been merged into this patch branch.
- New local patch branch: `codex/audit-20260927`, based on synchronized main. Package version remains the released baseline `2.0.1`; unmerged patch source is not a new release or verified desktop candidate.
- GitHub Pages reports `built` at `1182575`; HTTP 200 and asset names `index-DK6Y9cKj.js` / `index-BZHcZM-0.css` still match committed `docs/index.html`.
- Products `web/` matches all eight committed web files by SHA-256. Both local desktop executable hashes match the GitHub Release asset digests.
- Local installer SHA-256: `0E6692BD45B4F6779D1EB63AB6960DAF05ECDF37E011C3DFCEEA73B67195FEF2`.
- Local portable SHA-256: `9924B009B07E86E817B12275231C591710EBB20612A8205AA6A806D709F7EB3D`.
- `main` protection requires a PR and strict `verify`, enforces administrators, and disallows force pushes/deletions. Required approving review count is zero: this protects checks, but does not guarantee independent human review.
- No Release, Pages deployment, Products promotion, account change, or automation change occurred. Real WeChat paste verification and actual Electron candidate smoke remain separate release gates.

Audit evidence and the proposed improvement sequence: [audit/2026-09-27/README.md](audit/2026-09-27/README.md). Task state lives in Player Todo `TASK-14.1`; unresolved release gates remain under `TASK-14`.

## Promotion Rules

### 2026-09-27 studio feature candidate

`codex/studio-agent-20260927` continues the verified local audit commit `d0b1b42`, under the user's request to extend that work. It contains the voice-project-inspired neumorphic workbench, nine rebuilt article presets, a shared Agent JSON/CLI contract, and imagegen preparation/attachment workflow. The package version remains `2.0.1` until an approved release is prepared. This branch is a local source candidate; it is not merged, pushed, packaged, deployed or promoted to Products.

Implementation, screenshots, shared-skill installation and verification evidence: [studio delivery](design/2026-09-27/README.md). The installed skill lives in the user's shared skill root outside this repository; its local SHA-256 is recorded with the delivery evidence. The existing `docs/` Pages build remains untouched. Follow-on work can continue this candidate branch without pretending it is the synchronized main line.

### General rules

1. Development work only starts from a clean `main` synchronized with `origin/main`.
2. A desktop build is stored once under `candidates/<version>` until it passes the release gate.
3. Promotion to `release/` requires explicit approval, a recorded source commit, verification, desktop smoke testing, and an updated Products release record. Archive the previous version before promoting the verified candidate; do not rebuild or replace released assets silently.
4. A web release requires a fresh committed `docs/` build and a recorded deployed revision. A source commit alone is not a web-release claim.
5. Historical branches and unreachable Git objects are recovery evidence, never active release lines. Do not delete them without an explicit retention decision.
