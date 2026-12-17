# A09 · X11 图形来宾试验

这是面向低内存 Windows 主机的独立 X11 验证镜像。两种配置均使用 Linux、Xvfb、Openbox、xterm、`linux-session/stage.mjs` 输出的启动器及 `session.mjs` 监督器。`--browser` 使用默认 Chromium 启动分支。轻量配置显式设置 `AUTOS_XTERM_CANVAS=1`，在独立 xterm 内运行 Node 客户端，不模拟浏览器。

## 复现

在与 [串口镜像](linux-image.md) 相同的 Windows x64、Python 3.12、curl 和便携 QEMU 环境，另需主机 Node 22.13+ 构建会话覆盖层。请先关闭本项目其他测试 VM，预留至少 1 GiB 可用提交额度和数 GiB D 盘空间。只需要运行本地生成的单个 QEMU 进程，不使用管理员权限。

```powershell
cd D:\AgenticOS\AutOS
$env:TEMP = $env:TMP = "$PWD\build\linux"
New-Item -ItemType Directory -Force $env:TEMP | Out-Null
# 首次准备便携工具；若已完成 A10 准备则跳过
python -B distribution/tools.py
python -B distribution/graphics/guest.py smoke
python -B distribution/graphics/guest.py build --browser
python -B distribution/graphics/guest.py run --browser
```

`build` 只生成 `build/linux/graphics.iso` 及 `.iso.sha256`；`run` 核对校验值后只测试；`smoke` 依次执行二者。构建自 [Alpine v3.22 main](https://dl-cdn.alpinelinux.org/alpine/v3.22/main/x86_64/) 和 [community](https://dl-cdn.alpinelinux.org/alpine/v3.22/community/x86_64/)；基础输入见 `distribution/alpine.json`，图形 APK 的仓库、文件名和 SHA-256 见 `distribution/graphics/packages.json`，首次取自官方 HTTPS，不另行验签。滚动仓库会清理旧版本，应保留缓存。`/usr/lib/autos/` 包含本项目 `LICENSE` 与 `NOTICE`；第三方各有许可证，外发前仍需准备通知与相应源码。

脚本用 `-machine pc -accel tcg,tb-size=64 -cpu max -m 512 -smp 1 -display none -nic none`，只连串口和专用虚拟介质。它从虚拟光驱引导，同一 ISO 另以只读 virtio 介质提供 Xvfb 所需的大型 LLVM 和 Mesa 动态库，避免解包到内存。只格式化带 `AUTOS-GUI` 序列号和空盘标记的新建 128 MiB 数据文件；第二次启动复用同一 ext4 数据盘。不会覆盖串口镜像或已安装的串口机槽位。

每次运行新建 `build/linux/graphics-*/`，两次启动各限 330 秒，依次记录 `first.log`、`reboot.log`。检查窗口时使用 XTEST 输入和 `xdotool`，观察 `xwininfo -root -tree`；`xwd -root` 的 900×540 帧经 gzip/Base64 串口传回，由 `frame.py` 解码为 `desktop.png`。抓取的是合成数据下的来宾窗口，未共享主机目录或向宿主转发服务端口。

## 两种客户端

`--browser` 另构建 `browser.iso`，固定版本和哈希见 `browser.json`。运行时创建 `browser-*/browser.log`，单次启动限 480 秒，640 MiB RAM，2 个虚拟 CPU、96 MiB 多线程 TCG 翻译缓存和 256 MiB 新数据盘。分开执行 build 和 run 以释放构建内存。Rock Ridge 只读介质承载 Alpine Chromium 142.0.7444.59-r0 的原始启动器、沙箱助手、资源、中文字体及大型依赖。此版本仅限无外网的隔离测试，不应作为日常联网浏览器。会话在 D-Bus 下以 UID 65534 启动，未禁用浏览器沙箱。验证同时检查窗口类别、非纯色内容、实际落库的查询和渲染进程状态；浏览器路径试验用 Openbox 的 Alt+Tab。

轻量客户端使用相同的本地 Canvas HTTP 服务。输入任意查询，`:pin` 固定当前意图，`:list` 列出固定查询，`:open N` 重开第 N 条，`:show N` 按结果中的来源 ID、摘要哈希与行号重新获取证据原文，`:reset` 清空当前视图。它只记录最近打开的已固定目录 ID，启动时向服务重新查询，不从终端缓存读出结果。工作区文本输出前去除控制字符。图形试验由 `trial` 输入合成笔记和查询，非交互式远程桌面。

## 2026-12-17 轻量版实测

本次产物为 Windows Server 上的 `build/linux/graphics.iso`，SHA-256 `408744f03dc1374c6ad45168966289e29e9eb7b3f755717c4dd1aa8c79d63d1a`。工作区源码可能变化，重新构建后使用相邻校验文件。本次 `build/linux/graphics-f72m32_5/desktop.png` 的 SHA-256 为 `751ead1baf45a4a7e737cfdf9dd7e13a65ce789c6afbe07cc298ee7a3de29af9`。图中蓝色窗口是通用 Canvas 终端客户端，白色窗口是独立 shell。截图和日志仅保存在本地构建目录。共享的 `/contracts.mjs` 通过 `/opt/autos` 指向同一份会话服务源码；本试验不额外运行契约套件。

`first.log`：选择 AutOS，Ctrl+Alt+T 启动终端，实际键入 `echo Orchid > Orchid.md`；等待索引，Ctrl+Alt+J 切回，依次输入 `Orchid`、`:pin`、`:open 1`、`:show 1`。截图显示第 1 行原文。结束 Node 子进程后，新进程和重新打开的客户端恢复同一目录。Ctrl+Alt+Delete 第一次选择默认取消，第二次点击退出；HTTP 连接被拒绝，窗口树只剩选择器。

```text
A09 BOOT first 6.12.122-0-virt
A09 session uid=65534(nobody) gid=65534(nobody) groups=65534(nobody)
A09 launcher /usr/bin/autos-session pid=508
A09 service 539
A09 native xterm
A09 focus AutOS Canvas - Indexed
A09 saved 997bd81a65c641fa847de3f5d24e3579f8d1884c6bb8f6bd80a87e7e30ed96cb
A09 source evidence opened
A09 restarted 539 -> 772, recalled 997bd81a65c641fa847de3f5d24e3579f8d1884c6bb8f6bd80a87e7e30ed96cb
A09 cancelled logout
A09 logged out, listener closed
A09 chooser 4194334
A09 PASS first
```

`reboot.log`：关机后启动新的 QEMU 进程，没有重新创建笔记或固定查询；客户端从服务获取同一个保存 ID，并执行 `recall`。再次退出后回到选择器。整个 `smoke` 耗时 262.566 秒，退出码 0。

```text
A09 BOOT reboot 6.12.122-0-virt
A09 launcher /usr/bin/autos-session pid=505
A09 service 536
A09 saved 997bd81a65c641fa847de3f5d24e3579f8d1884c6bb8f6bd80a87e7e30ed96cb
A09 logged out, listener closed
A09 chooser 4194334
A09 PASS reboot
```

## 2026-12-17 Chromium：真实画布渲染、查询与注销通过

![离线 Linux 虚拟机 Chromium：通过 X11 键入 Orchid，画布命中刚创建的文件第一行](assets/linux-guest.png)

本次 `build/linux/browser.iso` SHA-256 为 `6a49a55de18e14b4a707b1bdb3d0eeb9bf53144229ecdad87778ece4f60c9279`。`browser-93u3o2s7/browser.log` 记录了完整试验（155.87 秒，退出码 0）。来宾中用 xterm 新建 `Orchid.md`，切回 Chromium 输入 `Orchid`。只读 SQLite 核对与画面检查均通过。`desktop.png` 显示中文“检索结果”和 `Orchid.md : 1`。退出后监听端口关闭并返回选择器。

```text
A09 renderer 675 Seccomp=2 NoNewPrivs=1
WM_CLASS(STRING) = "127.0.0.1", "Chromium"
A09 native xterm
A09 browser returned AutOS · 意图画布
A09 browser intent Orchid
A09 renderer 675 Seccomp=2 NoNewPrivs=1
A09 logged out, listener closed
A09 chooser 4194332
```

早期单核试验曾出现白屏和 `ChildThreadImpl::EnsureConnected()`。Chromium 的[子进程连接等待](https://chromium.googlesource.com/chromium/src/+/HEAD/content/child/child_thread_impl.cc)默认 15 秒。在模拟器中改用双核多线程 TCG、128 MiB `/dev/shm`、独立系统总线及 240 秒 IPC 等待。仅来宾使用 `AUTOS_TCG=1` 放宽服务健康检查。多项调整共同验证通过，未把改善归因于单一参数。白屏检查仍会拒绝早期失败记录。

## 验证边界

- 选择器是来宾 `xmessage`，只提供 AutOS 与退出，不进行账户认证。它读取暂存的 `autos.desktop` 的启动命令；不是 LightDM、PAM 或完整的多会话登录管理器。
- Xvfb 是内存中的真实 X11 服务器。不覆盖 Xorg 物理显示、键鼠设备、Wayland、中文显示质量或切回其他桌面；渲染进程状态不是完整沙箱审计。常规桌面的未验证项目仍见 [独立会话说明](linux-session.md)。
- 仅轻量试验终止监督器直接启动的来宾 `server/index.js --canvas` 子进程，验证其新 PID、客户端重启及保存的查询；不是模拟断电或整套桌面崩溃恢复。工作区和数据库位于试验数据盘，重启前正常卸载。仅供本地可信测试，本镜像没有生产登录隔离。
