---
project: markdown-to-wechat
type: agent-entry
status: active
created: 2026-06-12
updated: 2026-12-28
---

# AGENTS.md — 微信 Markdown 排版

这是 Markdown 转微信公众号排版工具的源码仓库入口。

新对话或新 Agent 继续迭代本项目时，先对齐项目状态，再进入实现。

## 必读入口

按顺序读取：

1. 本仓库的 `VERSIONING.md`、`README.md` 与 `package.json`。
2. 如涉及 Agent 任务或单文件命令行，读取 `AGENT_CONTROL.md` 与 `人文排版.md`。
3. 如涉及跨会话任务进度与验收门禁，查看当前任务追踪记录（Player Todo `TASK-14` 及后续子任务）。

## 当前项目状态

- 当前本地源码候选：`2.2.0-rc.3`（12 套内置主题：秋河、朱简、松烟、月白、青黛、竹青纸本、海棠、薯片纸袋、流金、人文、书页、对照；含 Electron 42 零信任加固、洁净离线包、Windows NTFS Junction / TOCTOU / 图像容器安全基线与 CLI 协议统一）。
- 前序本地源码候选：`2.2.0-rc.2`、`2.2.0-rc.1`。
- 既有源码小版本线：`2.1.1`（仅源码小版本，未发布 Release/Pages/安装包）。
- 当前对外正式发布线：`v2.1.0`；正式桌面资产与发布回执见 GitHub Release 与独立本地发布归档 `RELEASES.md`。
- `2.0.1`、`2.0.0` 为历史正式版本。
- GitHub：<https://github.com/Ansel-Poiesis/markdown-to-wechat>
- 网页预览：<https://ansel-poiesis.github.io/markdown-to-wechat/>
- 历史审计与设计证据：`audit/2026-09-27/README.md`、`design/2026-09-27/README.md`、`design/2026-11-06/README.md`；`2.1.0` 正式发布说明见 `release-notes/2.1.0.md`。

`main` 已启用分支保护：要求 PR、严格 `verify` 检查，禁止强推/删除且包含管理员。开发从同步且干净的主线建立独立分支；未经确认不合并、推送正式发布或提升安装包。

## 继续迭代时先做

1. 运行 `git status --short`，确认已有改动。
2. 保护用户或上一轮 Agent 留下的未提交改动，不要回滚不属于本轮的文件。
3. 对照 `VERSIONING.md` 与当前任务记录，判断本轮需求属于维护、补丁候选还是正式发布。
4. 如果涉及预览宽度、复制到公众号、主题样式或颜色系统，优先用浏览器截图或真实公众号后台验证。
5. 实现完成后，将版本判断和未决发布门更新到 `VERSIONING.md` 与对应任务记录。

## 发布边界

未经明确确认，不做这些动作：

- 创建 GitHub Release 或推送远端标签。
- 修改历史对外发布说明（如 `release-notes/2.1.0.md`）。
- 发布 GitHub Pages（重编并提交 `docs/`）或覆盖正式桌面安装包。
- 改变长期维护策略。
- 删除、覆盖或重置已有源码、构建产物和独立发布归档目录。

## 代码注意

- 微信公众号复制内容必须使用内联样式，不能依赖外部 CSS；输出不得含 `<div>`、`class`、`id`。
- 预览和复制相关逻辑要同时关注网页预览、手机预览和公众号后台真实呈现。
- 主题系统不要失控。新增主题应来自真实文章风格或稳定的复用需求。
- 构建输出 `docs/` 用于 GitHub Pages；不要把既有 `docs/` 文件当成可随意清理的临时产物。
- 公开仓严禁写入本机个人绝对路径、私有发布工具账号或客户端明文凭据；`npm run check:secrets` 为强制门禁。
- 技术架构、命令和核心约束见 `CLAUDE.md`。

## 交接格式

每次结束时，给出：

- 本轮结论：no-op / patch / release candidate / blocked。
- 改了哪些文件。
- 验证了什么。
- 下一步写回到了哪里。
- 是否需要明确确认。
