<div align="center">
  <img src="assets/logo.png" width="76" height="76" alt="Agy Cache Guard Logo" />
  <h1>Agy Cache Guard</h1>
  <p><strong>专为 Google Antigravity 打造的超轻量 <code>PreInvocation</code> 缓存保护钩子</strong></p>
  <p>在大上下文会话长时间静置后、调用模型之前主动拦截提醒，避免昂贵的 0% 缓存冷启动悄悄烧光你的 5 小时和周额度。</p>
  <p>
    <a href="README.md">English</a> | <strong>简体中文</strong>
  </p>
  <p>
    <img src="https://img.shields.io/badge/Zero%20Dependencies-Node.js%2018%2B-10B981?style=flat-square" alt="Zero Dependencies" />
    <img src="https://img.shields.io/badge/Antigravity-Native%20Plugin%20%26%20Hook-6366F1?style=flat-square" alt="Antigravity Native Plugin" />
    <img src="https://img.shields.io/badge/License-MIT-38BDF8?style=flat-square" alt="MIT License" />
  </p>
</div>

---

## 为什么需要这个钩子

在使用 Google Antigravity 进行长程开发时，很多时候额度骤降并不是因为连续高频编码，而是因为**离开一段时间后，在 300K 到 500K 的旧会话里随手发了一句追问**。

基于 Gemini 4 Neon (High) 超过 1,300 次真实请求的统计数据：

| 两次请求之间的空闲时长 | 缓存掉到 0% 的概率 | 在 300K 到 500K 会话中的后果 |
| --- | ---: | --- |
| `0 秒 到 60 秒`（连续工具调用） | **0.4%** | 缓存保持温热（命中率约 95% 到 99%） |
| `1 分钟 到 10 分钟` | **4% 到 11%** | 偶发淘汰 |
| `10 分钟 到 30 分钟` | **15.2%** | 冷启动风险明显升高 |
| `> 30 分钟`（离开一会儿 / 隔夜继续） | **65.5%** | 整段 300K 到 500K 历史按全量未命中输入计费 |

超过 **64% 的未命中输入 Token 浪费**，都来自静置超过 10 分钟后继续高上下文旧会话（包括后台任务延迟唤醒巨型主会话）。

**Agy Cache Guard** 会在模型调用发出**之前**替你踩一脚刹车。

---

## 功能效果

当本次请求同时满足以下两个条件时：

- **当前会话上下文 >= `180K` tokens**（可自定义）
- **距离上次模型响应已空闲 >= `10` 分钟**（可自定义）

`PreInvocation` 钩子会在真正消耗额度之前自动暂停，并给出清晰提示：

<p align="center">
  <img src="assets/preview-zh.png" alt="Agy Cache Guard 拦截预览" width="100%" />
</p>

```text
[Agy Cache Guard] 检测到高额 0% 缓存冷启动风险（已在调用模型前暂停）
- 当前上下文：约 265.7K tokens（阈值：180K）
- 空闲时长：18分42秒（阈值：10分钟）
- 暂停原因：大上下文会话静置较久后继续，极易触发 0% 缓存命中并按全量未命中输入计费。

建议操作：
1. 先执行 /compact 压缩上下文。
2. 新开会话，仅带入关键文件路径或简短摘要继续。
3. 如确认继续，请在 120 秒内重新发送一次即可单次放行。
```

### 核心特性

- **零缓存前缀污染**：正常放行只输出 `{}`，拦截提示仅通过 `errorMessage` 展示给用户，**绝不**向对话轨迹注入 `systemMessage`，不会人为破坏 Prompt Cache。
- **二次发送单次放行**：如果你确认就是要继续当前会话，120 秒内重新发送一次消息即可自动放行，不打断工作流。
- **识别上下文压缩**：自动检测最近一次响应后是否发生了 `CHECKPOINT` 压缩，避免误报。
- **超轻量、零依赖**：纯 Node.js 标准库实现，只尾部读取 `transcript.jsonl`（通常 `< 10ms`）。
- **Fail-open 安全兜底**：任何文件异常或解析错误都会默认放行，绝不卡死正常对话。

---

## 快速安装

### 方式一：命令行安装（macOS / Linux）

```sh
git clone https://github.com/EliaukoaYoW/agy-cache-guard.git
cd agy-cache-guard
sh ./install.sh --lang zh
```

（不加 `--lang zh` 时默认英文提示，也支持 `--lang auto` 自动根据输入语言切换。）

### 方式二：PowerShell 安装（Windows）

```powershell
git clone https://github.com/EliaukoaYoW/agy-cache-guard.git
cd agy-cache-guard
powershell -NoProfile -ExecutionPolicy Bypass -File .\install.ps1 -Lang zh
```

### 方式三：发给 Antigravity 自动安装

直接把下面这句话发给 Antigravity：

> 请帮我安装 `agy-cache-guard`（https://github.com/EliaukoaYoW/agy-cache-guard），使用项目自带安装脚本并开启中文提示，运行 `node --test` 验证后确认插件已加载。

### 卸载

```sh
sh ./uninstall.sh
# 如需保留个人配置：
sh ./uninstall.sh --keep-config
```

---

## 配置说明

插件默认配置位于 `config.json`：

```json
{
  "enabled": true,
  "minContextTokens": 180000,
  "minIdleMinutes": 10,
  "mode": "confirm",
  "bypassWindowSeconds": 120,
  "language": "en",
  "desktopNotification": false
}
```

推荐将个人覆盖配置写入数据目录（更新插件时不会被覆盖）：

- macOS / Linux：`~/.gemini/antigravity/plugin_data/agy-cache-guard/config.json`
- Windows：`%USERPROFILE%\.gemini\antigravity\plugin_data\agy-cache-guard\config.json`

| 配置项 | 默认值 | 说明 |
| --- | --- | --- |
| `enabled` | `true` | 总开关 |
| `minContextTokens` | `180000` | 触发保护的上下文 Token 阈值（`input_tokens + cache_read_tokens`） |
| `minIdleMinutes` | `10` | 触发保护的空闲分钟数阈值 |
| `mode` | `"confirm"` | `"confirm"`（拦截一次，窗口内重发即放行）、`"strict"`（始终拦截）、`"warn_only"`（仅发桌面通知不拦截） |
| `bypassWindowSeconds` | `120` | `"confirm"` 模式下的单次放行确认窗口（秒） |
| `language` | `"en"` | 提示语言：`"en"`、`"zh"` 或 `"auto"`（按用户输入语言自动识别） |
| `desktopNotification` | `false` | 是否同时发送系统桌面通知（macOS `osascript` / Linux `notify-send`） |

同时支持环境变量覆盖：
`AGY_CACHE_GUARD_ENABLED`、`AGY_CACHE_GUARD_MIN_TOKENS`、`AGY_CACHE_GUARD_MIN_IDLE_MIN`、`AGY_CACHE_GUARD_MODE`、`AGY_CACHE_GUARD_BYPASS_SEC`、`AGY_CACHE_GUARD_LANG`。

---

## 工作原理

```text
发送新消息（或后台任务唤醒会话）
        |
        v
PreInvocation 钩子运行 scripts/cache-guard.mjs（< 10ms）
        |
        +--> 尾部扫描 transcript.jsonl，定位最近一条 PLANNER_RESPONSE
        |
        +--> 上下文 < 180K 或 空闲 < 10分钟 或刚完成压缩？ ---> 返回 {}（直接放行）
        |
        +--> 120 秒内已对同一步骤提醒过？ --------------------> 返回 {}（单次放行）
        |
        +--> 满足高风险条件 ---------------------------------> 返回 terminate + errorMessage 提醒
```

---

## 本地测试

零外部依赖，直接运行 Node.js 内置测试套件：

```sh
node --test
```

---

## 开源协议

[MIT](LICENSE)
