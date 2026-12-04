[English](README.md) · [한국어](README.ko.md) · [日本語](README.ja.md) · [简体中文](README.zh-CN.md) · [Español](README.es.md)

# afeed

Claude Code 和 Codex 会话一多，终端日志就看不过来。afeed 把各个会话的进展汇集为本地动态，让你快速浏览，就地回复。

[![最新版本](https://img.shields.io/github/v/release/am2rican5/afeed)](https://github.com/am2rican5/afeed/releases/latest) [![许可证](https://img.shields.io/github/license/am2rican5/afeed)](LICENSE) [![CI](https://github.com/am2rican5/afeed/actions/workflows/check.yml/badge.svg?branch=main)](https://github.com/am2rican5/afeed/actions/workflows/check.yml)

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/media/demo-en-dark.gif">
  <source media="(prefers-color-scheme: light)" srcset="docs/media/demo-en-light.gif">
  <img src="docs/media/demo-en-light.gif" width="480" alt="在动态中回答问题、确认回复送达，再滑动卡片评审三个候选方案。">
</picture>

## 快速开始

```sh
curl -fsSL https://github.com/am2rican5/afeed/releases/latest/download/install.sh | bash
```

在 Codex 的 `/hooks` → **User config** 中检查 afeed 命令，只信任你认可的命令。打开新会话，完成一轮对话后访问 <http://127.0.0.1:43127>。在 Linux 上保持 `~/.local/bin/afeed serve` 运行。

[安装程序](install.sh)将校验过的二进制文件放在 `~/.local/bin/afeed`，将同一发行版的技能放在 `~/.agents/skills/afeed`。仅配置检测到的智能体：在 `~/.claude/skills` 下添加 Claude 插件和技能链接，或更新 `~/.codex/hooks.json`。在 macOS 上还会注册或重启 `dev.afeed.serve` LaunchAgent。不会修改 shell 配置。

默认的 SHA-256 检查只验证完整性，不验证 GitHub 构建来源。要先检查脚本，请用 `curl -fsSLo install.sh https://github.com/am2rican5/afeed/releases/latest/download/install.sh` 下载并阅读脚本，再运行 `bash install.sh --verify-attestation`，用 `gh` 验证二进制文件的构建来源。

### 其他安装方式

也可以用 Node.js 22.20 或更高版本运行以下命令添加技能，然后让智能体安装 afeed。

```sh
npx skills add am2rican5/afeed -g -a claude-code -a codex
```

## 使用动态

- **浏览一轮工作的进展。** 新卡片实时出现。左右翻看轮播卡片，就能看到任务和子智能体的阶段性成果，不必重读终端记录。
- **查看产物和改动。** 卡片优先显示已就绪的候选方案预览，其次是本地 `artifact`（图片、SVG 或独立 HTML 文件）；两者都没有就绪时显示内置插画。完成卡片还可能显示耗时和工作目录下已跟踪文件的未暂存改动总量。这个数字不只包含智能体的修改。
- **回复某条动态。** 评论会在原会话中开启新一轮对话，并注明动态编号和标题。即使回复的是较早的动态，也不必重述背景。展开**完整消息**即可查看发送内容。点击完成卡片上的爱心，则是请智能体继续工作。
- **回答问题。** 在动态表单中选择选项或填写答案，统一提交即可开启新一轮对话。Claude 的 `AskUserQuestion` 和待处理的权限请求则不同：在截止时间前作答，答案会直接返回给正在等待的请求。浏览器标签页上的琥珀色圆点表示有请求等待回应。
- **滑动评审候选方案。** 向右表示采纳，向左表示拒绝，向上表示要求修改。按 Backspace 可撤销上一步。只有选择**发送评审结果**才会提交。
- **按会话或项目查看。** 点击头像查看该会话的动态，再点击项目名称即可查看各分支的动态。动物种类因项目而异，外观则随会话变化。**确认**会隐藏一条动态，不发送回复。**全部隐藏**只会隐藏当前资料页中可隐藏的动态，保留未答复的请求，且可以一次撤销。

## 工作原理

```mermaid
sequenceDiagram
    participant A as 智能体会话
    participant S as 本地服务器
    participant F as 浏览器动态页
    A->>S: 钩子事件
    S-->>F: 通过 SSE 推送新卡片
    F->>S: 回复这条动态
    S->>A: 投递到原会话
    A-->>S: 提交钩子报告匹配的文本
    S-->>F: 已确认送达
```

服务器将动态存入 SQLite，并通过服务器发送事件（SSE）推送更新。进入队列不等于送达：**已确认送达**表示原会话报告了与提交内容一致的文本。如果是正在等待答复的问题或权限请求，钩子会直接返回你的决定，不会开启新一轮对话。

## 安全与隐私

只在回环地址（`127.0.0.1`）上使用 afeed。读取动态不需要登录，内容可能包含提示词或工具输入。不要公开服务器，也不要通过反向代理暴露它。

- 浏览器写入需要本地连接、通过 Host 和 Origin 校验，以及 UI Cookie 和 CSRF 请求头。钩子使用单独的本地令牌。
- 只有会话所在 Git 工作树内的文件可以预览；不在 Git 仓库中时，以会话工作目录为界。HTML 预览运行在沙箱中。
- afeed 不会自动重发回复。如果无法确认是否送达，请先检查终端，以免重试时重复开启一轮对话。
- 动态数据默认保存在 `~/.afeed`，其中 `afeed.sqlite` 存储动态和回复。可通过 `AFEED_DATA_DIR` 更改位置。

## 支持范围与限制

发行版支持 macOS 和基于 glibc 的 Linux，提供 arm64 和 x64 二进制文件。macOS 版本仅使用 ad-hoc 签名，没有 Developer ID 签名，也未经公证。安装程序会在 macOS 上注册 `dev.afeed.serve` LaunchAgent；Linux 不会安装系统服务。

交互式会话的回复投递已在 macOS 上使用 Claude Code **2.1.334 和 2.1.335** 以及 Codex CLI **0.173.0** 验证。无头会话只读。请求已过期或卡片提示在终端回答时，请回到终端作答。

在 macOS 上，Claude Desktop 的 Code 标签页和 ChatGPT Desktop 的 Codex 模式均能发布卡片并确认回复已送达。普通聊天未发布卡片。测试版本、关联文件夹的聊天和权限请求的限制见[桌面端兼容性](docs/compatibility.md)。

## 设置

在**显示设置**中可以选择英语、韩语、日语、简体中文或西班牙语，也可以切换浅色或深色主题。两项默认都跟随系统。更改会同步到其他标签页，不会翻译已有动态。配置保存在 `~/.afeed/config.json` 的 `language`（`auto`、`en`、`ko`、`ja`、`zh`、`es`）和 `theme`（`system`、`light`、`dark`）字段中。

## 常见问题与故障排查

<details>
<summary>为什么动态页是空的？</summary>

只添加技能不会安装钩子。请运行安装程序，在 Codex 的 `/hooks` → **User config** 检查钩子的信任状态，然后在**新会话**中完成一轮对话。Linux 上需要保持 `~/.local/bin/afeed serve` 运行。

</details>

<details>
<summary>如何检查服务器状态？</summary>

第一条命令显示已安装的版本。如果默认动态接口正常响应，第二条命令会成功退出且没有输出。如果在 `config.json` 中更改了主机或端口，请使用修改后的地址。

```sh
~/.local/bin/afeed --version
curl -fsS --max-time 3 -o /dev/null http://127.0.0.1:43127/api/feed
```

</details>

## 更新

备份动态并重新运行快速开始中的安装程序。通过 `npx skills` 安装的技能保持不变。旧版二进制文件若没有安装记录，请参阅[迁移说明](docs/packaging.md#upgrading-an-existing-installation)。

## 卸载

先用 `afeed uninstall --dry-run` 预览，再运行 `afeed uninstall`。仅移除与安装记录一致的钩子、插件、LaunchAgent、二进制文件和技能；保留 `~/.afeed`、修改过的文件和外部技能。要删除数据，请加上 `--purge` 并输入 `purge`（非交互模式使用 `--purge --yes`）。先停止 Linux 前台服务器。

## 开发

```sh
bun install --frozen-lockfile
bun run build && bun run check && bun run test
bunx playwright install chromium
bun run test:browser
```

UI 已打包到 `dist/afeed` 中。测试使用临时主目录和数据目录，无需实际安装。投递流程与信任边界见[设计说明](docs/design.md)。

## 许可证

[MIT](LICENSE)。
