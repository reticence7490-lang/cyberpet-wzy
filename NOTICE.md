# NOTICE · 第三方组件与素材

本仓库**只包含代码**。下面这些内容不随仓库分发，使用前请自行获取并遵守各自的许可。

## 不入库的内容

| 内容 | 位置（本地） | 版权 / 许可 |
| --- | --- | --- |
| Live2D Cubism Core 运行库 `live2dcubismcore.min.js` | `public/live2d/` | © Live2D Inc. 专有许可，**不允许再分发**；请从 <https://www.live2d.com/en/sdk/download/web/> 自行下载 |
| Live2D 模型（`.moc3` / 贴图 / 动作 / 表情等） | `public/live2d/` | 各模型作者所有；本仓库不含任何模型 |
| 用户 API Key、聊天记录、日志 | `data/`（已 gitignore） | 属于使用者本人 |

> 仓库作者本机使用的模型来自其自行获取的模型包，仅作个人使用，未上传到本仓库。

## 代码依赖（通过 npm 安装，非本仓库源码）

| 依赖 | 许可 |
| --- | --- |
| [Electron](https://www.electronjs.org/) | MIT |
| [Vue 3](https://vuejs.org/) | MIT |
| [Vite](https://vitejs.dev/) | MIT |
| [PixiJS 7](https://pixijs.com/) | MIT |
| [pixi-live2d-display](https://github.com/guansss/pixi-live2d-display) | MIT |

## 语音

语音合成与识别使用 **Windows 自带的 SAPI / System.Speech**（系统组件，随 Windows 授权），
本仓库只调用它，不附带任何语音数据或音色库。

## 模型调用

默认接口指向 Moonshot（Kimi）的 OpenAI 兼容 API，也可换成任何兼容服务。
模型服务的使用条款、计费与内容合规由你与服务商之间的协议决定，与本项目无关。
