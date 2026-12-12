# public/live2d —— 需要你自己放东西进来

这个目录**不随仓库分发**（`.gitignore` 已忽略），因为里面的两样东西都不能由我替你传播：

## 1. Live2D Cubism Core（必需）

`live2dcubismcore.min.js` 是 Live2D Inc. 的官方运行库，**版权归 Live2D Inc.**，
许可协议不允许第三方镜像或再分发。

- 下载：<https://www.live2d.com/en/sdk/download/web/>
- 取压缩包里的 `Core/live2dcubismcore.min.js`，放到本目录（与本说明同级）。
- `index.html` 里已经用 `<script src="./live2d/live2dcubismcore.min.js"></script>` 引它。

没有这个文件，页面会白屏，控制台报 `Live2DCubismCore is not defined`。

## 2. 一个 Live2D Cubism 3/4 模型（必需）

本仓库不含任何模型文件。请使用你自己拥有授权的模型，目录结构大致如下：

```
public/live2d/你的模型名/
  your.model3.json
  your.moc3
  your.physics3.json
  your.cdi3.json
  textures/...
  expressions/...
  motions/...
```

然后在设置页「形象」里填模型路径与配置文件（默认读 `data/cyberpet-config.json` 的
`pet.model` / `pet.modelFile` 两项，也可以在界面上改）。

> 默认值里的 `MousseJiu1.0` 只是作者本机使用的模型名，仓库里并没有它。

## 授权提示

Live2D 模型通常是画师的作品，**不要**把别人的模型（含免费发布的）打包进你自己的仓库再分发。
如果是你自己画的或买了商用授权，记得在仓库 `NOTICE.md` 里写清来源与授权。
