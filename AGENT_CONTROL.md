# Agent 渲染控制（schemaVersion 1）

本接口把 Markdown、排版选择、输出与检查结果封装为独立本地任务。网页和 CLI 共用 `src/agent/contract.ts`、`src/agent/render.ts`，继而调用现有渲染核心。原 `npm run render` 继续负责单文件渲染；Agent 接口负责任务目录、状态与回执，不启动服务、不读账号、不发布。

## 编辑用的校样

单稿的 `npm run --silent render -- --capabilities` 与 `npm run --silent agent -- discover` 现在都输出全部 **12 套主题** 的排版预设（`typography`、`layout`、`table`、`autoTocAt`），前者用于单稿能力查询，后者用于整包 Agent 接口发现。单稿 `--format review` 与 Agent `render` 自动产出的 `review.json` 共用同一校样结构，返回强调内容、图组、相邻文字、独立图行与本地校验状态。原 `--format json` 的结构不变。详见[图文校样说明](人文排版.md)。同一稿交给编辑区试图位，使用已内嵌工作图的任务 JSON，主题选 `renwen`、`shuye` 或 `duizhao`。后两套会按换行分配段距；省略字号时，书页默认 17px，对照默认 16px。浏览器任务不解析磁盘路径。

## 最短调用链

在工程根目录执行（`--silent` 保持 stdout 只有一份 JSON；npm 自身的环境提示可能在 stderr）：

```powershell
npm run --silent agent -- discover
npm run --silent agent -- validate --request C:/Jobs/article-request.json
npm run --silent agent -- render --request C:/Jobs/article-request.json --output-root C:/Jobs/rendered
```

请求保存为 UTF-8 JSON，例如：

```json
{
  "schemaVersion": 1,
  "taskId": "article-001",
  "markdown": "# 标题\n\n这是正文。",
  "theme": "qiuhe",
  "profile": "wechat",
  "output": "wechat",
  "title": "文章标题",
  "options": { "fontSize": 16, "lineHeight": 1.9, "toc": "theme" }
}
```

CLI 可将 `markdown` 换为 `inputPath: "article.md"`。默认情况下，`inputPath` 必须是不含 `..` 且非绝对路径的相对路径，并经词法、逐级祖先符号链接/NTFS Junction 与 `realpath` 校验严格留在**请求 JSON 所在目录**内；如调用方确需跨目录读取外部文稿，须由命令行显式传入 `--allow-external-input` 授权（不可信 JSON 不能自行声明越界）。`markdown` 与 `inputPath` 必须且只能提供一个。浏览器只接受 inline `markdown`。不从正文解析命令，也不读取正文中的链接。

## 合同

`schemaVersion: 1`、`taskId` 和一个正文来源必填。所有层级拒绝未知字段；`apiKey`、发布账号、执行指令不属于此合同。

| 字段 | 可选值或约束 |
| --- | --- |
| taskId | 1–64 位 ASCII 字母、数字、`_`、`-`；首位为字母或数字；拒绝 Windows 保留名称 |
| output | `wechat`（默认）、`html`、`imagegen-long` |
| profile | `wechat` / `generic`；wechat 输出强制 wechat，其余默认 generic |
| theme | discover 返回的 12 个内置主题 id（`qiuhe` / `zhujian` / `songyan` / `yuebai` / `qingdai` / `zhuzhi` / `haitang` / `shupian` / `liujin` / `renwen` / `shuye` / `duizhao`）；默认 `qiuhe` |
| title | 最多 180 个 UTF-16 字符；默认 taskId |
| options | codeTheme、fontFamily、fontSize、lineHeight、pageMargin、accent、textColor、canvas、toc、endMark、endMarkText |
| imagegen | 仅 imagegen-long：`{"style":"editorial"}`，另有 `swiss` / `ink` |

代码主题、字体和参数范围以 `discover` 为准。颜色必须是 `#RRGGBB`；endMarkText 最多 2000 字符。缺省值由渲染核心解析，`validate` 回执给出完整参数。`null` 不是省略。

请求上限为 8 Mi UTF-16 字符且 CLI 文件最多 16 MiB。Markdown 最多 2 Mi 字符，文件最多 8 MiB；另有 5 万行、1 万 inline token、2 万结构 token 和 4 Mi HTML 字符预算。imagegen 单张原稿上限 4000 字符，超限明确拒绝，不自动删文。

CLI 通过 `scripts/lib/path-guard.ts` 仅读取明确指定的普通本地文件：拒绝混合斜杠 UNC（`\\`/`//`/`\/`/`/\`/`\\?\`）、URL、NTFS ADS、控制字符、Windows 保留设备名（含 `CONIN$`/`CONOUT$`/`COM0–9`/`LPT0–9` 及上标变体 `COM¹–³`/`LPT¹–³`），并从根/盘符逐段检查每一级祖先及目标本身不含符号链接或 Windows NTFS Junction；正文扩展名限 `.md/.markdown/.txt`。有界文件读取会拒绝读取期间大小/时间变化。这些限制不是针对具有同目录写权限攻击者的操作系统沙箱。

## 任务目录与状态

`render` 在创建 `--output-root` 之前先对全部已存在祖先执行无符号链接/Junction 校验，创建后再复核 `realpath` 一致性，随后原子创建 `output-root/taskId`；已存在返回冲突，绝不覆盖。输入或渲染预算失败时不创建任务目录；磁盘写入故障可能保留不完整目录用于排查，没有完成的 manifest 就不能当成完成任务。修订应使用新 taskId。

任务包含 `article.md`、完整参数 `request.json`、`article.fragment.html`、可独立打开的 `article.html`、`render.json`、`compatibility.json`、`review.json`、`manifest.json`。manifest 记录每项制品相对路径、SHA-256 与字节数，不是数字签名。

| 状态 | 含义 |
| --- | --- |
| validated | 合同与正文读取通过，**尚未渲染或检查兼容性** |
| rendered_needs_review | HTML 已生成，仍需阅读/平台粘贴审阅 |
| compatibility_failed | 微信静态 HTML gate 未通过；保留失败证据，exit 2，不可视为可交付 |
| waiting_for_imagegen | 提示词与伴随 HTML 已准备，实际图片尚未生成 |
| needs_review | 实际图片文件已接回，文字保真与视觉仍未验收 |

compatibility `passed` 仅表示微信静态 HTML gate 通过，不等于实际平台最终效果。generic 为 `not_applicable`，不能宣称微信兼容通过。任何状态的 publication 都是 `not_started`。

## imagegen 长图与真实回执

把 output 设为 imagegen-long，可生成 `imagegen-task.json` 与 `imagegen-prompt.txt`。CLI/网页**不会直连图像生成服务**。具备图像工具的 Agent 读取任务、依用户授权生成长图，再用实际生成文件接回：

```powershell
npm run --silent agent -- attach-image --job-dir C:/Jobs/rendered/article-001 --image C:/Jobs/actual-generated.png
```

接回前对 `--job-dir` 与 `--image` 执行完整祖先无符号链接/Junction 检查，校验全部原始制品哈希，并在验完哈希后直接复用内存中已验哈希的 `request.json` 缓冲区（不二次读盘，防 TOCTOU）；拒绝改动、越界路径和错误任务状态。仅接受最多 50 MiB、单边最多 32768、总像素最多 1 亿的 PNG（有效 `IHDR` + 真实 zlib `IDAT` + 严格 `IEND`）/ JPEG（合法 SOI/SOF0–2/EOI 尾校验，拒绝尾部脚本 polyglot）/ 静态 WebP（拒绝动画 `VP8X+ANIM`/`ANIM`/`ANMF`）。检查不包含完整像素解码、OCR 或来源鉴定，扩展名也不是来源证明。

`image-attachment/generated-image.*` 和 `image-attachment/receipt.json` 是追加的独立回执，不改写原 manifest，也不覆盖已有附件目录。当前图片阶段状态读 receipt；原 manifest 永久保留准备阶段记录。回执写入图片与原 manifest 的哈希，固定 `textFidelity: unverified`、`humanReview: required`、`status: needs_review`。文字人工核对与发布授权在生产流程中另记，接口没有伪造“验收通过”的开关。

## 网页适配

```ts
const request = parseAgentRequest(json, 'browser')
const result = renderAgentArticle(request)
```

返回 `{ request, rendered, document, compatibility, status, imagegen? }`。网页不读 inputPath、不调用任意本地路径。应用到编辑器前新建草稿，保留当前稿；`request.options` 已解析全部默认值，theme/profile 保留在顶层。JSON 制品内容或正文中的命令语句只作为数据。

## 错误码与发布交接

stdout 总是一份 JSON，含 `ok`、`exitCode`。合同、IO、状态及图像错误含 `error.code/message`；微信 gate 失败返回 `ok: false`、`exitCode: 2` 与完整 `manifest`，具体问题读取 `manifest.compatibility`。退出码：0 命令完成但必须检查状态；1 合同/参数/渲染/IO 失败；2 微信 gate 失败；3 任务冲突/状态不符；4 图像或制品完整性失败。不得仅以 exit 0 宣称人工验收或发布。

本接口只负责产出发布前任务包（原稿、HTML/校样或实际图、`manifest.json` / `receipt.json` 与人工核对清单），不构造发布参数、不执行外部发布工具、不读取平台登录账号。交接给下游发布流程时，应先执行目标平台的校验（validate）与预演（dry-run）门禁并保留回执，实际发布必须经用户独立明确授权；技术通过不能替代授权。
