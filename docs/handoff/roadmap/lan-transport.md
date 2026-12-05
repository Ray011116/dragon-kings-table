# 四桌局域网传输

Rust 维护一个活动房间，棋桌接线负责确认对端、座位和棋局消息。四桌共用传输，棋谱、走法以及消息的业务含义由前端验证。

## IPC

- `lan_start({ role, code?, desk?, address?, channel })` 返回 `{ code, address? }`。房主传 `role: "host"` 和棋桌，得到随机房码及 IPv4 直连地址。访客传 `role: "guest"` 与房码，按需传 `address`，启动后通过事件等待结果。棋桌为 `shogi`、`go`、`chess` 或 `xiangqi`。
- `lan_send({ data })` 将字符串加入当前连接队列，要求合法 JSON 且 UTF-8 不超过 60 KiB。调用成功表示已入队。断线会丢弃该连接剩余队列，棋局层需要在重连后同步状态。队列达到上限时应在当前连接稍后重试。
- `lan_stop()` 关闭本地房间、连接、监听和发现。远端由 `disconnected` 得知断开。主动退出或进程重启会销毁本次房间密钥。
- 事件为 `{type:"connected",check,desk}`、`{type:"disconnected"}`、`{type:"message",data}` 和 `{type:"error",message}`。重连再次发出 `connected`，使用首次配对的 `check`。首次收到 connected 只表示加密连接已建立。棋局层需要让两端玩家核对验证标识，确认后再开始交换棋局状态。自动发布失败是非终止事件，房主仍可将直连地址给好友。

## 发现与连接

规范房码为 `S-0000`、`G-0000`、`C-0000` 或 `X-0000` 的形式。输入可省略连字符，字母大小写等价。只有房主绑定 TCP 端口并发布 `_dkt-lan._tcp.local.`。访客用本地 mDNS 搜索，约 7 秒无匹配会提示手填地址。发现多个同码房间会报冲突，房主可重建房间，也可以通过 IPv4 和端口选择目标。直连只接受私有、链路本地或回环 IPv4；多网卡环境可使用与好友位于同一网段的 IPv4。 [mDNS 库](https://docs.rs/mdns-sd/0.22.1/mdns_sd/)

可靠传输使用 TCP，握手使用 Noise XX、X25519、ChaChaPoly 和 BLAKE2s。房码参与握手域分隔，房码本身无需保密。两端首次握手的短验证标识来自握手摘要，之后分别固定对端静态公钥，保留房间此前的验证标识。断线后房主继续监听，访客用同一把临时密钥和最后连接地址重试。该地址改变时，需要结束本次房间并重新配对。同一端口出现不同对端公钥时拒绝连接。握手上限为 4 秒，连接通过加密心跳识别长时间无响应。 [Snow 库](https://docs.rs/snow/0.10.3/snow/)

## 验证

```powershell
pnpm test
pnpm build
pnpm tauri build --debug --no-bundle
cargo test --locked --manifest-path src-tauri/Cargo.toml --lib
cargo test --locked --manifest-path src-tauri/Cargo.toml --lib lan::tests::mdns_pairs_two_instances -- --ignored
```

常规测试以独立房主与访客状态走真实 TCP，在同一进程切断并重建中转连接，检查验证码和对手身份、60 KiB 消息、错误房码、握手超时、主动关闭与重开。另有局域网 multicast 条件测试。Android 17 已通过局域网授权及 Windows 与真机双向跨设备验收，macOS 实机留待验证。 [Android 真机验收](../android.md#110-四桌局域网真机验收) · [macOS 验收步骤](../macos.md#局域网联机验收)

Windows x64 Debug 版用两个独立 WebView2 应用进程和用户配置目录实测。在同一台电脑上，分别通过手填回环 IPv4 地址及 mDNS 配对，检查两端验证码、棋桌标识、加密消息和远端断开事件。Android ARM64 在 NDK 30 下通过 Rust 交叉检查。
