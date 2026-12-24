# 手机副屏 PhoneLink

把一台旧手机装在电动车车把上，当作主手机的“播放副屏”：显示正在播放的歌曲或有声书（封面、标题、进度），可以切歌、暂停、快进快退、切换来源 App。主手机放在口袋里照常使用。

- 两台手机通过**蓝牙直连**，播放控制和状态同步无需热点。在线查找歌词和下载新版需要网络。
- 主手机通过系统“通知使用权”读取播放器的媒体会话，不需要 root，支持网易云、QQ 音乐、酷狗、喜马拉雅、番茄畅听等
- 副屏建议 root：开机自启、静默更新

## 安装

到 [Releases](https://github.com/chen-pi-2007/phonelink/releases) 下载 APK，两台手机装同一个包，首次打开时选择“主手机”或“副屏”。之后 App 会自动检查更新：
- 主手机：提示有新版，点一下安装
- 副屏：从主手机蓝牙接收新版，或自己联网下载，root 静默安装

## 副屏使用

- 歌名旁的“词”在列表与舞台间切换。点封面可放大，再点封面或“词”回到原来的歌词布局。横划封面仍可切歌。
- 拿到逐字时间时，字词按各自时长点亮。只有逐行时间时，整句点亮。
- 两端都升级到 v0.11.0 或更新版本，可使用蓝牙对时。打开副屏设置里的“同步”，查看歌词来源、时间粒度和往返耗时。所有歌都偏早可把“全部歌曲”推后，每步 50 ms。仅某一首有偏差可调“本首歌词”，每步 0.1 秒。点数值复位。
- 主手机开启可选的律动权限后，播放支持的音乐应用时可传送频谱。副屏在“外观”中调节强度，默认标准。日光主题和关闭律动均会请求主机停止频谱采集。
- 需要检查律动信号时，在主手机设置里打开“音频测试”，先试“系统频谱”。“播放捕获”仅用于对照，需单独授权，用完可点该行的“停止”。
- 点右上角连接状态进入“设备与更新”，也可以从齿轮进入。副屏实体音量键调节主手机音量。

## 开发

- JDK 17，Android SDK 34
- 用 `./gradlew testDebugUnitTest` 和 `node --test app/src/main/assets/ui/test/*.test.js` 跑逻辑测试。
- 电脑用 Chrome 打开 `app/src/main/assets/ui/index.html` 进入演示。安装 `playwright-core` 后可运行 `node tools/check-display.cjs`，设置环境变量 `PL_SCREENSHOTS` 为截图目录可保留画面。模拟数据仅用于检查交互和时序，耳机延迟需在实际播放链路核实。
- 可选的 Android 原生界面回归使用 Robolectric。在电脑运行 `./gradlew --init-script tools/native-ui.init.gradle '-Pandroid.useAndroidX=true' testDebugUnitTest --tests '*InterfaceTest'`，首次需联网下载测试环境。图标、角色选择和音频测试页截图默认在 `build/native-ui`，也可用 `PL_SCREENSHOTS` 指定。
- 签名证书不在本仓库，构建时从 `D:\tool\keys\phonelink` 读取（环境变量 `PHONELINK_KEYS_DIR` 可改）
- 发版：改 `app/build.gradle` 的 `versionCode` / `versionName`，然后 `python tools/release.py "更新说明"`
