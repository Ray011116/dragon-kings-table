# 1.1.0 Windows 与 Android 发布核对

1.1.0 的 Windows x64 安装器、正式签名 Android ARM64 APK、引擎对应源码和 SHA-256 清单已上传，标签对应提交 `c08eda3`。核对以实际 APK 条目和 Windows 安装资源的 SHA-256 为准。Release 说明保留两份权重的许可核对结果和 Android 16 KiB 页兼容限制。 [GitHub Release v1.1.0](https://github.com/Ray011116/dragon-kings-table/releases/tag/v1.1.0)

## 引擎、模型和源码

| 组件 | 已核对的版本与对应源码 | 分发材料 |
| --- | --- | --- |
| YaneuraOu | V9.00 `a5ee2786c0030edc7d4a1cdfe94b04dffec55493`。Windows `3c73762cf1dd708be8abb674b39ee1bc2c59774fe98e5daf010839a928943c3e` 与官方 `NNUE_halfkp_256x2_32_32` SSE4.2 程序字节一致。Android `de5a784945b6e0808173d1b54399053f91367639ddc5bd3356997f04fbd7ca47` 与固定版本本地构建一致 | 两端补 GPLv3 文本。附官方源码和 Android 构建脚本及去掉 AArch64 `-mfpu=neon` 的补丁。 [官方发布与 Windows 对应源码](https://github.com/yaneurao/YaneuraOu/releases/tag/V9.00) · [Android 构建脚本](../../scripts/build-android-engine.ps1) |
| Suisho5 | 两端 `nn.bin` 一致，SHA-256 `768068f0d534a0603a5d38bcd143de6bbca820d5f1c95a14d40863e5b7892d76`。发布页允许下载用于 YaneuraOu，原压缩包只有 `nn.bin` | 未找到适用于这份权重的再分发许可。公开附件前取得权利方许可，或经确认改用有明确分发条款的版本。 [上游发布](https://github.com/yaneurao/YaneuraOu/releases/tag/suisho5) |
| Stockfish | Stockfish 19 `edb0d9db6731067ec50ce619ff372b463bc4dd5d`。Windows x64 和 Android ARM64 均为官方 Universal 程序。嵌入网络为 `nn-1a298aa575a0.nnue`，SHA-256 `1a298aa575a085434d29027978dc36867fe9c5bcea9376654b7a8eba1e52dfc2` | GNU GPLv3、作者表、Makefile 和平台构建脚本随源码提供，嵌入网络按 CC0 保留。 [对应源码](https://github.com/official-stockfish/Stockfish/tree/edb0d9db6731067ec50ce619ff372b463bc4dd5d) · [网络许可](https://github.com/official-stockfish/networks/blob/master/LICENSE) |
| Pikafish | 2026-09-06 `4c17cee11f888ae1d48a9494f2e2239f019f0a1f`。两端的程序与官方压缩包一致。两端 `pikafish.nnue` SHA-256 `7d13d73569a9b571ba0eb20cf1596247bc2a42738967e61afef6482b231e900e` | 程序按 GPLv3 或更新版本准备源码、许可和作者表。独立权重仅限合法用途，商业用途需要许可。随官方包的条款未明确第三方重新打包分发此权重的授权，公开附件前需核实。CC0 条款适用于上游为 Fairy-Stockfish 训练的另一套权重。 [官方发布](https://github.com/official-pikafish/Pikafish/releases/tag/Pikafish-2026-09-06) · [权重条款](https://github.com/official-pikafish/Networks#nnue-license) |
| KataGo | 1.18.1 `92ee95c0a4b25fec214da00951ab69e97e207729`。Windows 程序和 DLL 均匹配官方 Eigen AVX2 ZIP，Android 与仓库的固定构建候选一致。两端使用 g170 b6c96 模型，SHA-256 `48d6754de3c4754f95bf6a5ca40957a49e5e915aaaeede133a17b9ccf8fa5fcb` | 程序 MIT、模型 CC0、Android 依赖通知随包。Windows 实际 DLL 为 bzip2 1.0.8、libzip 1.11.4、OpenSSL 3.6.3、zlib 1.3.2，准备相应许可证。随包 MSVC 14.51 CRT 按 Microsoft REDIST 条款核对。 [对应源码](https://github.com/lightvector/KataGo/tree/92ee95c0a4b25fec214da00951ab69e97e207729) · [模型许可](https://katagotraining.org/network_license/) · [Microsoft REDIST](https://learn.microsoft.com/en-us/visualstudio/releases/2026/redistribution) |

本机构建机将上游源码归档、Android 补丁、许可和源包暂存于 `src-tauri/target/release-audit-v1.1.0/`。源码及构建材料应与可公开的安装包在同一 Release 提供。若换用其他权重、二进制或构建选项，按实际输出重做清单和回归。

## 本地候选制品

2026-12-05 基于 `c983505` 的应用代码重新打包。Windows 安装器解包后逐字节核对新增许可和引擎，原生离线冒烟通过五桌启动和四个引擎。Android 从全新 4 KiB 页 Android 17 模拟器通过安装、启动及同证书覆盖安装，四个引擎程序、三份独立权重和新增将棋许可均与核对记录一致。源包按内部清单验证了八个源码和构建输入。

| 文件 | SHA-256 |
| --- | --- |
| `Dragon-Kings-Table_1.1.0_Windows_x64_local-candidate.exe` | `cf76e6c497ce2a719e273aa0acc3906b8b509693a732195655b09beb18f075c9` |
| `Dragon-Kings-Table_1.1.0_Android_ARM64_local-candidate.apk` | `1dc0237498e54089cf8a95e7279bfc6833fdd479419ff65e9e34fd1675d12967` |
| `Dragon-Kings-Table_1.1.0_Engine-Corresponding-Source.zip` | `1bc6c92b0153432d9ad87e2903f027e63ed4865cc8aca484dabc9d768057a7d2` |

Android 包通过 16 KiB ZIP 对齐检查。按 ELF 程序头核对，应用本体、YaneuraOu 和 KataGo 的 LOAD 段通过 16 KiB 对齐，Stockfish 与 Pikafish 的官方 Android 程序各有三个 LOAD 段的 `p_align` 为 `0x1000`。16 KiB 页设备的两个引擎需用正确对齐的程序重新打包后验证。 [Android 16 KiB 页指南](https://developer.android.com/guide/practices/page-sizes)

## Android 直接分发签名

本机为首个直接分发版本新建了单独的签名证书，证书 SHA-256 为 `91a321dd9c4fad3d4b9a62b1cefde967f5b7eb97ccd69a17f8edb1d3f686d56b`。密钥库在当前 Windows 用户的 `%LOCALAPPDATA%\DragonKingsTable\signing`，口令用该用户的 Windows DPAPI 加密保存在同目录。未来同应用 ID 的直接分发版本需沿用同一密钥。换机前用受信任的密码管理方式分别转存密钥库与口令。DPAPI 文件只供原 Windows 用户解开。证书指纹可公开，密钥库和口令留在本地。

PowerShell 7 使用 `package-android-engine.ps1 -Release -NoticesDirectory <许可证目录>` 生成未签名包。构建工具目录使用支持 `zipalign -P 16` 的 Android Build Tools。把密钥库口令载入当前进程的 `DKT_ANDROID_KEYSTORE_PASSWORD`，完成后从进程环境删除。签名脚本校验正常应用 ID、版本、非 Debug 标记、APK 签名与 ZIP 对齐。

```powershell
./scripts/sign-android-release.ps1 -Apk $unsignedApk -Keystore $keystore `
    -KeyAlias 'dragon-kings-table-release' -BuildTools $buildTools -Output $signedApk
```

以前同应用 ID 的测试签名 APK 与新证书不同。需要迁移这些安装的档案时，先从应用导出备份，然后在新签名安装中导入。隔离 QA 应用 ID 可以继续单独使用。 [Android 应用签名](https://developer.android.com/studio/publish/app-signing)

## GitHub 发布

权重授权或替代资源核定后，构建并验证 Windows 安装包、同证书 Android 升级、源包与校验清单。由有仓库 Contents 写权限的 GitHub CLI 或 REST 凭据创建 `v1.1.0` 草稿。上传后通过 API 核对每个附件的文件名、大小和 SHA-256，确认标签指向实际构建提交后再发布。 [GitHub Release API](https://docs.github.com/en/rest/releases/releases) · [Release 附件 API](https://docs.github.com/en/rest/releases/assets)
