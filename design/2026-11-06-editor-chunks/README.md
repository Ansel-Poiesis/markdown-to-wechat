# TASK-54 AC3 编辑器分块

本轮在 `codex/task54-mobile-regression-20261106` 的干净 `061b2d9` 上续接，仍为源码 2.1.1 的本地 patch。唯一产品配置改动为 `vite.config.ts`：将 `@codemirror/state`、`@codemirror/view` 及 Rolldown 默认递归包含的依赖归入 `editor-core`。Markdown 功能、编辑快捷键、Vue 组件和依赖版本保持原样；Vite 的异步模块预加载继续加载编辑面板与核心。没有提高 `chunkSizeWarningLimit`。

这是单块大小和缓存边界优化。首次加载仍需要全部编辑器代码，多一个 JS 请求；总下载量略有增加，不据此声称首屏延迟、总传输或物理手机性能提升。

## 同机前后构建

Windows、Node.js 24.18.0、已安装 Vite 8.1.5，使用相同 `node_modules`、配置外源码和 `npm run build-only`。未安装、升级或联网。原始文件字节与 Node `gzipSync` 默认参数保持相同比较口径；Vite 日志与 Node 计算器的 gzip 数值不同，此处前后比较以 JSON 的统一测量列为准。

| 指标 | 改前 | 改后 | 变化 |
|---|---:|---:|---:|
| EditorPane JS | 627,814 B | 383,133 B | -39.0% |
| 独立 editor-core JS | 无 | 245,076 B | 独立缓存边界 |
| 最大 JS chunk | 627,814 B | 383,133 B | 低于默认 500 kB 提示阈值 |
| 全部 JS 总量 | 1,040,775 B | 1,041,200 B | +425 B，约 +0.04% |
| 全部 JS gzip 总量 | 354,928 B | 355,710 B | +782 B，约 +0.22% |
| >500kB 构建提示 | 有 | 无 | 未调整提示阈值 |

产物名、字节和 SHA-256 见 [before.json](before.json)、[after.json](after.json)；配置指纹在 `after.json`。命令输出见 [改前](build-before.log)、[改后](build-after.log)。改前构建来自本轮分支起点，改后指纹经过最终构建复核。

## 验证与边界

- `npm run verify`：TypeScript、Oxlint、ESLint、29 文件 / 256 测试、生产构建与敏感信息扫描通过，见 [verify.log](verify.log)。
- `node scripts/editor-smoke.mjs`：复用原有 CDP 临时浏览器和 loopback 静态服务，实际派发键盘、文本和触控输入。桌面 1280×900、手机 390×844 覆盖核心/面板资源加载、输入与预览同步、Ctrl+B、Ctrl+Z、Enter 列表续行、自动保存、深色模式、刷新恢复；手机还覆盖编辑/预览切换。报告见 [editor-report.json](editor-report.json)，截图见 [桌面](1280-editor.png)、[手机](390-editor.png)。
- `npm run smoke:browser`：九主题×桌面/手机及边界共23个组合，另9项菜单/深色/焦点交互通过，运行时异常0。报告见 [viewport-report.json](viewport-report.json)、[执行日志](viewport-smoke.log)。原AC4基线保留在同级 `2026-11-06/`。
- 与上一轮29张截图比较，25张文件哈希一致。其余4张保留在 [comparisons](comparisons/)；月白桌面差异仅291像素，位于“已保存”提示区域，320px浅色图91像素不同，两张深色图仍有像素差异。检查结果及范围见 [final-check.json](final-check.json)、[screenshot-pixel-differences.json](screenshot-pixel-differences.json)。目视未见布局变化，不宣称所有截图逐像素一致或先生审美签收。
- 仍是本机 Chromium 模拟；没有进行物理手机、Safari、公众号后台、网络延迟或缓存命中率测量。没有生成生产 `docs/`、推送、发布、打包 Electron 或改版本号。

本机 Dev-Knowledge 检索中，`chunk` 命中的 DEV-SM11/DEV-SOL-B08 是文本检索分块，`bundle` 命中的 DEV-SM38 是 Python 离线交付，均与本任务的 JS 输出分块条件不匹配，未采用。沿用 DEV-DLV-D04 的窄屏/键盘/焦点实际验证原则；Rolldown 语法与递归依赖语义依据已安装包 `node_modules/rolldown/dist/shared/define-config-BhJ90aEv.d.mts` 的本机声明核实，没有引入新构建插件。

复跑顺序：`npm run verify` → `node scripts/editor-smoke.mjs` → `npm run smoke:browser`。后二者输出 `browser-smoke/`；确认当前源码、配置和产物指纹后另存新证据，不覆盖此处历史比较。任务状态与 AC 勾选由主 Agent 统一回写 Player Todo。
