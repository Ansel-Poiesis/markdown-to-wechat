# TASK-54 移动交互修复与九主题视觉基线

本轮为 **2.1.1 源码线的本地 patch**。分支 `codex/task54-mobile-regression-20261106`，起点 `6de4c53bb269e972521418c5857096e49d08ef48`。未推送、未生成 `docs/`、未部署 Pages、未打包桌面端；Electron 冻结。活跃任务状态由 Player Todo TASK-54 管理。

## AC2 实现与复核

- 原底栏 48px 扣除上下 5px padding，按钮仅 38px；现底栏 56px 扣除上下 6px，按钮 44px。safe-area 留在底部，主内容高度同步扣除 56px 与安全区。
- 选中项恢复 accent 实线标记，配合文字颜色、内凹背景及唯一 `aria-current="page"`。深浅模式均可见。
- 639px 及以下顶栏把反馈、日夜切换、导出收进原生 `details/summary`；可见“更多”文字，`aria-label="更多操作"`，Agent、更多、复制三个入口均 44×44px。菜单项最低 44px。Escape 关闭并回到 summary；选操作前先关闭菜单、恢复焦点，再派发操作。
- 独立只读复核覆盖 320/375/390/639px、Enter/Space/Tab/Escape 和触控。安全区 34px 模拟时，主内容 bottom=754 与底栏 top=754 相接，底栏高 90px、按钮仍高 44px。此为 Chromium 模拟证据，未作 iOS Safari 或物理手机验收。

## AC4 基线与比较

`npm run smoke:browser` 先重建本轮源码，通过本机 Chrome/Edge 的 CDP `Emulation.setDeviceMetricsOverride` 设置 CSS viewport，手机场景启用触摸模拟并派发实际 touchStart/touchEnd。每张截图对应的 `innerWidth/innerHeight`、触摸能力、主题选中状态、按钮尺寸、页面/预览溢出与运行时异常均写入 [viewport-report.json](viewport-report.json)。该报告的 `sourceCommit` 表示分支起点；实际受测源码和构建以其中 `files[].sha256` 绑定。

主矩阵为九主题×1280×900 桌面 / 390×844 手机，共 18 张；另有 320/375/768/1024/1920 宽度的 5 张边界图，以及手机更多菜单、深色模式 6 张。当前 29 张均存 [baseline](baseline/)，逐图哈希见 [baseline-sha256.json](baseline-sha256.json)。DOM 快照保留在被 gitignore 的 `browser-smoke/`。

以下对比为同一欢迎原稿的基线观察，用于识别后续非预期变化，未作先生的审美签收。桌面保留三栏与主题选择上下文，手机突出文章实际折行和底部导航。

| 主题 | 此次可见区别与回归关注点 | 桌面 | 手机 |
|---|---|---|---|
| 秋河 | 暖白纸面、红棕短线、衬线标题，关注标题折行和段距 | [图](baseline/desktop-1280x900-qiuhe.png) | [图](baseline/mobile-390x844-qiuhe.png) |
| 朱简 | 刊头左侧朱红竖线、红色章节编号，关注竖线与文本对齐 | [图](baseline/desktop-1280x900-zhujian.png) | [图](baseline/mobile-390x844-zhujian.png) |
| 松烟 | 黑白封面、目录、灰底导语与编号章节，关注信息密度及目录占高 | [图](baseline/desktop-1280x900-songyan.png) | [图](baseline/mobile-390x844-songyan.png) |
| 月白 | 青灰索引、浅蓝目录/导语底，关注目录和编号标块 | [图](baseline/desktop-1280x900-yuebai.png) | [图](baseline/mobile-390x844-yuebai.png) |
| 青黛 | 浅绿圆角刊头、陶红引用边线，关注刊头折行和引用边距 | [图](baseline/desktop-1280x900-qingdai.png) | [图](baseline/mobile-390x844-qingdai.png) |
| 竹青纸本 | 居中衬线刊头、细绿横线、空心编号框，关注居中与细线 | [图](baseline/desktop-1280x900-zhuzhi.png) | [图](baseline/mobile-390x844-zhuzhi.png) |
| 海棠 | 灰粉纸面、胭脂短线和章节文字，关注低饱和背景与正文分离 | [图](baseline/desktop-1280x900-haitang.png) | [图](baseline/mobile-390x844-haitang.png) |
| 薯片纸袋 | 纸袋色封面、黑粗顶线、橙边导语、深色编号块，关注块间间距 | [图](baseline/desktop-1280x900-shupian.png) | [图](baseline/mobile-390x844-shupian.png) |
| 流金 | 金色竖线、浅金目录与导语、描边章节编号，关注目录和金色强调 | [图](baseline/desktop-1280x900-liujin.png) | [图](baseline/mobile-390x844-liujin.png) |

23 个主题/视口组合和 9 项菜单/日夜/焦点交互全部通过；未发现页面或预览横向溢出，运行时异常 0。欢迎原稿无图片，因此本基线不覆盖图片加载、全篇长文、真实剪贴板、Safari、物理设备或公众号后台粘贴。原工程构建仍有大于 500kB 的 chunk 提示，本轮未调整拆包。

## 后续复跑

1. 使用带原生 WebSocket 的 Node.js 22+，本机安装 Chrome/Edge（可设 `CHROME_PATH`）；运行 `npm run smoke:browser`。
2. 保留本目录的基线，对照 `browser-smoke/<viewport>-<theme>.png` 与报告。浏览器、字体、DPR 和文章不同会造成像素差异；先核对相同输入，再判断主题变化。
3. 主题修改需逐对查看桌面和手机图，并说明刊头、目录、标题、导语与正文的变化。脚本检查几何/交互，人工评审负责审美；有意更新基线时另存日期目录及哈希。

最终 `npm run verify` exit 0：TypeScript、双 lint、29 文件 / 256 测试、生产构建与密钥扫描均通过，日志见 [verify.log](verify.log)；浏览器执行日志见 [smoke.log](smoke.log)。归档报告中的源码/脚本/构建指纹已再次与实盘逐项比较，无不匹配。知识库 DEV-DLV-D04 的“窄屏、键盘、焦点实际验证后交接”影响了本轮验证选择；DEV-SM08-SOL-001 带强制修订标记且面向全栈/Docker，未采用其参考实现或部署流程。本轮未写知识库、个人评级和 Poiesis 归档事实。
