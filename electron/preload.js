// 预加载脚本：只把必要的 IPC 通道漏给页面，不把整个 node 暴露进去
const { contextBridge, ipcRenderer } = require("electron")

const ALLOWED_RECEIVE = [
  "conv:update",
  "cfg:update",
  "chat:delta",
  "chat:done",
  "chat:error",
  "chat:tool",
  "tool:confirm",
  "tool:log",
  "toggle-recording",
  "shortcut-updated",
  "shortcut-update-failed",
  "pet:state",
  "pet:cursor"
]

const api = {
  invoke: (channel, ...args) => ipcRenderer.invoke(channel, ...args),
  send: (channel, ...args) => ipcRenderer.send(channel, ...args),
  sendSync: (channel, ...args) => ipcRenderer.sendSync(channel, ...args),
  on: (channel, listener) => {
    if (!ALLOWED_RECEIVE.includes(channel)) return () => {}
    const wrapped = (event, ...args) => listener(event, ...args)
    ipcRenderer.on(channel, wrapped)
    return () => ipcRenderer.removeListener(channel, wrapped)
  },
  removeAllListeners: (channel) => {
    if (!ALLOWED_RECEIVE.includes(channel)) return
    ipcRenderer.removeAllListeners(channel)
  }
}

contextBridge.exposeInMainWorld("electron", { ipcRenderer: api })
