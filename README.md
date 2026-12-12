# CyberPet · 小九

一只住在 Windows 桌面上的 Live2D 桌宠：**能陪你聊天、有声音、会看你的文件、也能帮你整理文件**。

它不是个「会动的贴纸」——后面接的是真正的对话模型（Moonshot / Kimi，任何 OpenAI 兼容接口都行），
支持流式输出和工具调用；说话走 Windows 自带的语音合成，耳朵也是 Windows 自带的语音识别。
所有能力都锁在一个工作区目录里，想动你的文件必须先弹卡片让你点确认。

![桌宠](docs/pet.png)

![设置页](docs/settings-llm.png)

---

## 它现在会什么

| 能力 | 实现 |
| --- | --- |
| 形象 | Live2D Cubism 3/4 模型，跟着鼠标看、点她会转头、说话时嘴巴跟着动 |
| 大脑 | `https://api.moonshot.cn/v1`（默认 `kimi-k3.1-pro-highspeed`），流式输出 + function calling |
| 声音 | Windows SAPI 语音合成（默认 `Microsoft Huihui Desktop`），按句流式朗读，可调音调/语速/音量 |
| 耳朵 | Windows 自带语音识别，`Ctrl+Alt+L` 说话，说完自动发出去 |
| 手脚 | 9 个文件工具：列目录 / 读 / 写 / 追加 / 建目录 / 移动 / 删除（进回收站）/ 搜索 / 用系统程序打开 |
| 安全 | 所有文件操作限制在「工作区」内，路径解析带越界校验；写/删/移动一律先弹确认卡片 |
| 记忆 | 最近 12 轮对话存在 `data/conversations.json`，关了再开还记得刚才聊了什么 |
| 表情 | 模型自带的 8 个表情，按情绪切换（开心/得意/赞许/好奇/害羞/难过/无语/尴尬/生气） |

---

## 环境要求

- **Windows 10 / 11**（语音合成与识别都基于 Windows SAPI）
- 一个 **Live2D Cubism 3/4 模型** + **Cubism Core 运行库**（仓库里不带，见下面第 2 步）
- 运行不需要装 Node（`start-pet.cmd` 直接用 `node_modules` 里的 Electron）；只有改代码/打包才需要 Node 18+

---

## 快速开始

### 1. 装依赖

```bat
cd live2dDemo
npm install
```

### 2. 放两份「不能由仓库分发」的东西

见 [`public/live2d/README.md`](public/live2d/README.md)：把 Live2D 官方的
`live2dcubismcore.min.js` 和**你自己有授权的模型**放进 `public/live2d/`。

### 3. 启动

双击 **`start-pet.cmd`**（或 `npm start`）。

它会先做几项自检，然后把 `data/app.log` 的最后几行打给你——闪退原因都在那里面。

### 4. 填 API Key

首次启动会弹出设置窗口（也可以点人物右下角的 ⚙）：

1. 切到「大脑」，把 Key 粘进去，点**保存**
2. 点**测试连接**，看到「连接正常」就行

Key 存在本机 `data/cyberpet-config.json`，**只在本机**；聊天记录里不会出现 Key，设置页也只显示打码后的样子。

默认接口与模型：

| 项 | 默认值 |
| --- | --- |
| 接口地址 | `https://api.moonshot.cn/v1` |
| 模型 | `kimi-k3.1-pro-highspeed`（也能选 `kimi-k3.1-pro` / `kimi-k3`，或手填其它兼容模型） |
| 思考强度 | `low`（想让她多想就调高，代价是慢） |

---

## 怎么用

- **说话**：点人物右下角的 💬，或按 `Ctrl+Alt+L` 直接说话
- **拖动**：按住人物拖，窗口跟着走；松手会自动贴到屏幕底部
- **设置**：右键人物 → 设置，或点 ⚙
- **退出**：设置页「聊天」里最下面，或右键 → 退出

想让她干活，直接说人话就行，比如：

> 在桌宠工作区里建个「笔记」目录，然后把今天的待办写个 todo.md

她会先说明要做什么，再弹一张**确认卡片**（写明路径和内容），你点「允许」才真正落盘。

---

## 配置

配置文件：`data/cyberpet-config.json`（第一次启动自动生成）

| 段 | 说明 |
| --- | --- |
| `llm` | `baseURL` / `apiKey` / `model` / `reasoningEffort` / `maxToolRounds` / `historyTurns` / `systemPrompt` |
| `tts` | `enabled` / `provider`（`sapi`）/ `voice`（`声音名\|语言\|性别`）/ `pitch` / `rate` / `volume` / `maxChars` |
| `asr` | `enabled` / `language`（默认 `zh-CN`） |
| `files` | `root`（工作区，默认 `工作区/`）/ `allowWrite` / `requireConfirm` |
| `pet` | `name` / `model`（模型目录名）/ `modelFile`（`.model3.json` 文件名） |
| `shortcut` | 语音输入快捷键，默认 `Ctrl+Alt+L` |

也可以直接用环境变量覆盖数据目录：`CYBERPET_DATA_DIR=D:\somewhere`。

---

## 语音这块的坑（重要）

这台实现上有个不太常见的限制：**部分安全软件会拦住 `electron.exe` 调用 SAPI**，
表现是「合成失败 / 系统未安装该语音」。所以语音不是进程内直接调，而是：

```
渲染进程 → 主进程 → wscript.exe → electron/scripts/run-engine.vbs → powershell.exe → engine.ps1 → System.Speech
```

一句话：**用系统的 PowerShell 去合成，绕开对 Electron 进程的限制**。

如果你在自己机器上第一次说话没声音：

1. 看 `data/app.log` 里有没有 `tts` 相关的错误
2. 把 `electron.exe` 在安全软件里放行（或临时关掉弹窗拦截）
3. 设置页「声音」里点**试听一句**，能出声说明链路是通的

---

## 目录结构

```
live2dDemo/
├─ electron/            主进程
│  ├─ main.js           窗口、IPC、快捷键、生命周期
│  ├─ preload.js        只把必要通道漏给页面
│  ├─ lib/
│  │  ├─ config.js      配置读写（含老版本 %APPDATA% 数据迁移）
│  │  ├─ paths.js       数据目录/临时目录/工作区解析
│  │  ├─ persona.js     人设、情绪 → 表情映射
│  │  ├─ llm.js         OpenAI 兼容流式对话 + 工具调用循环
│  │  ├─ tts.js         语音合成（SAPI 引擎 + 缓存）
│  │  ├─ asr.js         语音识别（把麦克风 wav 交给引擎）
│  │  └─ tools.js       9 个文件工具 + 路径越界防护
│  └─ scripts/          SAPI 引擎（ps1 + vbs 启动器）
├─ src/                渲染进程（Vue 3 + TS）
│  ├─ main.ts           入口：按 hash 决定渲染桌宠还是设置页
│  ├─ app.vue           桌面上的她：气泡、快捷输入、确认卡片、右键菜单
│  ├─ store.ts          页面状态 + IPC 统一出口
│  ├─ components/       PetView / ChatPanel / BrainPanel / VoicePanel / FilePanel / ModelPanel / ShortcutPanel
│  ├─ live2d/           模型加载、嘴型、表情、拖动与贴底
│  └─ lib/              语音播放、麦克风录音、文本切句
├─ tests/               纯逻辑单测（npm test）
├─ public/live2d/       模型与 Cubism Core 放这里（不入库）
└─ data/                运行时数据：配置、聊天记录、日志（不入库）
```

---

## 已知限制

- 只支持 Windows（SAPI）
- 没有打包成 exe：需要 `npm install` 后 `start-pet.cmd` 启动；要单文件分发的话得自己接 electron-builder
- 语音识别走系统引擎，说的是「普通话」，方言/口音重的时候识别率会掉
- 拖动窗口用的是轮询光标位置而不是系统拖拽（为了保证「拖不准也不丢」），极低帧率下会有一点点滞后

---

## 隐私

- API Key、聊天记录、日志全部在本地 `data/`，没有任何上报
- 文件工具默认只允许碰 `工作区/`，删东西进回收站而不是直接抹掉
- 唯一的出网请求是**你配置的那个模型接口**

---

## 许可

代码用 [MIT](LICENSE)。**不含**任何 Live2D 模型文件与 Cubism Core 运行库，
这两者的版权与使用条款见 [NOTICE.md](NOTICE.md)。
