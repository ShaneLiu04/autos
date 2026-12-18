# AutOS 原生桌面与能力生态

## Windows · 单命令会话

准备 Node.js 22.13+、npm 和可用的 Windows 交互桌面。在仓库根目录执行：

```powershell
npm.cmd --prefix agentic-os ci
npm.cmd --prefix agentic-os run native
```

首次安装依赖后也可以双击 `Start-AutOS.cmd`。此入口由 Electron 在当前用户的本地配置下拉起独立 Node 服务，操作系统分配一个空闲回环端口，不复用已经监听 7667 的服务。请先退出同一用户配置下已运行的旧版意图面板。原有的 `run system` 和 `run desktop -- --system` 双进程方式仍保留。

默认首次启动把随附示例复制到 Electron `userData/local/examples`，状态在 `userData/local/state`。会话数据与旧的网页示例库不互相迁移。要处理真实文件，请同时提供两个不嵌套的专用绝对路径：

```powershell
$env:AGENTICOS_WORKSPACE='D:\Projects\Selected'
$env:AGENTICOS_DATA='D:\Projects\AutOS-State'
npm.cmd --prefix agentic-os run native
```

只选择允许 AutOS 索引的目录。不要选择整个用户目录或包含凭据的目录。数据位于本机，不是加密保险箱。原生模式默认关闭远程模型，使用已安装的本地能力；媒体、语音、写作模型及 Java 工作者需要单独准备。

### 操作与恢复

- 左侧系统导航访问首页、检索、画布、证据、意图、发现、创作、能力和控制。`Alt+Left` 返回上一页。演示模式隐藏导航。在窄屏上使用页面导航。
- `Ctrl+Alt+J` 唤起全局面板，冲突时尝试 `Ctrl+Alt+K`。输入“能力中心”“工作画布”“控制中心”“证据与时间”或“运行能力：检查检索质量”。持续目标、主动发现和待审数量沿用统一服务，不在扩展里重复实现。
- 托盘可用时，关闭主窗口隐藏到托盘，后台服务继续运行。托盘菜单可再次显示窗口、唤起面板或退出服务。退出后重开只恢复已保存的页面路径与工作区数据，不恢复 URL 参数、临时选区、未保存表单或麦克风权限。服务意外退出时先清空临时授权，再在原端口尝试重启；一分钟内最多重启两次，持续失败会退出。
- 文稿只在用户保存后持久化。桌面服务停止期间没有后台计算。会话目录按本机系统用户隔离，不包含在线账号、云同步或新的身份认证系统。

### 语音与图片

按 [本地模型配置](roadmap.md#activity-runtime) 安装语音和视觉资源。`Ctrl+I` 选择一张 JPEG/PNG（最大 4 MiB，视觉解码上限 1600 万像素）。按住 `F8` 说出描述，等待本机听写预览，松开后核对最终文本；按回车才会发起图文匹配。也可用键盘反复更改描述。`Esc` 或撤销授权清除临时图片，不加入长期索引。

按住说话最长 15 秒。原生模式周期性转写录音前缀，不足两秒的短句通常只有终稿。松键、替换或撤销会取消旧预览，预览不写入意图栏，不触发执行。独立面板使用 `--interim` 开启相同行为。该实现不是逐 token 流式解码、常驻监听或实时桌面视频理解。图文核对使用本地 Chinese CLIP，余弦分数不是概率，场景候选来自固定词表。

## A22 · 第三方能力

在「能力中心」试用示例包，核对声明后安装。再选择 `回归测试.csv`，核对摘要并授权，运行能力，确认后加入工作画布。独立作者可通过文件选择器导入 JSON 包，无须改动核心代码。安装和读取是两个不同动作；服务端负责校验、计算和发布。用户撤权、卸载或资料变化后，旧引用不可用。独立示例和命令行验证见 [SDK 指南](../sdk/README.md)。

当前能力包只提供受限数据处理与标准视图，不允许执行第三方代码、安装系统驱动、加载自定义模型权重或联网。用户自行生成的笔记、截图和导出副本不随撤权追回。

## Linux X11

`linux-session/stage.mjs` 生成供现有 Linux 登录管理器使用的会话文件，启动器要求非 root 用户、独立的 `HOME` 与 `DISPLAY`。默认使用 `--system`，从该用户的工作区和状态目录启动服务；保留 `AUTOS_SESSION_MODE=canvas` 兼容轻量模式。登录认证、账户创建和显示设备由宿主 Linux 提供。两个独立目录的会话互不共享已安装能力，不能据此推断已完成真实多用户登录认证。

Windows 上的图形虚拟盘验收复用 [离线工具准备](linux-image.md)和 [X11 构建依赖](linux-graphics.md)。在仓库根目录准备 `build/linux`、校验过的 Alpine 包与便携 QEMU 后执行：

```powershell
$env:TEMP = $env:TMP = "$PWD\build\linux"
python -B -u distribution/graphics/slots.py
```

每次新建 `build/linux/desktop-slots-*/`。三份混合镜像分别为 `desk1`、`desk2` 和刻意移除验收模块的 `deskbad`。`--reuse` 对已有镜像进行 SHA-256 核验后重新跑测试，不会重编译变更后的代码。系统从虚拟硬盘启动，安装和试升级只使用新建的数据盘或其副本，程序不写物理磁盘。建议预留至少 1.5 GiB 可用提交额度，避免与本地模型同时运行。

本次测试经过 5 次 QEMU 启动：首次安装、重启、升级、故障试启动、回滚启动。非 root X11 会话中通过 xterm 写入合成文档，以全局快捷键返回，固定查询；通过本地系统接口安装声明式能力、授权该文档、执行并固定到画布。验证服务进程异常退出后的查询恢复，重启和升级前后的固定查询 ID、扩展安装版本与画布结果保持一致。缺少验收模块时拒绝切换活动槽，并校验活动数据盘哈希未变化。

这是虚拟盘安装与回滚试验，不是日用 Linux 发行版。使用 Xvfb、Openbox 和轻量 xterm 客户端进行离线自动化验证，未在此轮验证裸机驱动、实体显示器、真实多用户图形登录、系统包签名或完整 Chromium 图形安装器。不要将测试镜像用于日常联网工作。

## 验收入口

```powershell
python -X utf8 scripts/demos/21-22-native.py --check
python -X utf8 scripts/check-extensions.py
python -X utf8 scripts/demos/21-visual.py
node agentic-os/node_modules/electron/cli.js scripts/check-voice-electron.mjs --interim --zh
node agentic-os/node_modules/electron/cli.js scripts/check-voice-electron.mjs --interim --image
node --test linux-session/session.test.mjs
```

桌面验收使用临时配置和合成 CSV。去掉 `--check` 可录制实际 Electron 窗口内容；测试以应用事件唤起面板，未向其他应用发送键盘输入。验收会终止本次测试自己启动的服务以验证自动恢复，并在退出桌面后检查监听端口已关闭。外部能力包导入测试使用 Python Playwright 与 Chrome。语音验收使用 Windows Huihui 合成音色及模拟麦克风，图片验收使用本地灯塔样本，不读取用户剪贴板和活动窗口内容。
