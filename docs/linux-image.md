# AutOS Linux · x86_64 串口版

这是 A10 的最小离线系统镜像，启动的是 Linux 版 Node 和仓库里的 `agentic-os/server/index.js --canvas`。不是 Windows 进程的远程前端。无网络设备，服务只监听来宾 `127.0.0.1:7664`，不向宿主开放。没有捆绑 A09 的 X11 会话、浏览器、媒体工具、Java 或 npm 依赖；不代表图形桌面、富文档、外部模型或整套 A09/A10 已验收。

## 在 Windows PowerShell 复现

验证环境：Windows Server 10.0.20348 x64、Python 3.12.10（需 3.11+）、`curl.exe` 8.13.0、QEMU Windows 11.1.94（11.2.0-rc4 构建）。建议 D 盘预留 4 GiB、主机至少 1 GiB 可用提交额度。单实例顺序运行；不要在 VM 运行中升级、复制数据或重复解压工具。

```powershell
cd D:\AgenticOS\AutOS
$env:TEMP = $env:TMP = "$PWD\build\linux"
New-Item -ItemType Directory -Force $env:TEMP | Out-Null
python -B distribution/tools.py
python -B distribution/vm.py smoke
```

`tools.py` 仅解压，不执行安装器。`smoke` 构建 `autos-v1.iso`、`autos-v2.iso`、故意缺失入口的 `autos-broken.iso` 与各自 `.iso.sha256`，在 `build/linux/acceptance-*/` 创建独立测试机，保留串口日志。所有下载、工具和二进制产物只在被 Git 忽略的 `build/linux/`。首次下载需 HTTPS，缓存齐备后可离线重跑。上游滚动仓库可能移除固定版本，需自存已验证的输入；校验不符会中止，不自动改用最新版。仅需要镜像时可跳过 `tools.py`，运行 `python -B distribution/image.py v2`。

### 独立安装与使用

```powershell
python -B distribution/image.py v1
python -B distribution/vm.py live v1
python -B distribution/vm.py install v1
python -B distribution/vm.py run
python -B distribution/image.py v2
python -B distribution/vm.py upgrade v2
python -B distribution/vm.py run
```

`live` 从 ISO 光盘启动，状态只在内存。`install` 是宿主侧写入**全新虚拟机文件**，不支持覆盖已有 `build/linux/machine`。复制混合 ISO 为 BIOS 可引导的 `system.raw`，另建带标记的 128 MiB `data.raw`。只在首次检测到专用 virtio 序列号和空盘标记时初始化 ext4，挂载到 `/state`，分别存放 `workspace`、`db` 和 `home`。没有物理盘直通、宿主目录挂载或宿主引导器更改。数据未加密，仅用于本地试验。

`run` 在串口进入 UID 65534 的来宾 shell。首次在空工作区执行 `node /probe.mjs autos-seed`，它以独占创建方式写入 `Orchid.md`，查询并固定一个语义目录。输入 `exit` 关机；再次运行 `run`，执行 `node /probe.mjs autos-recall` 检查恢复。任意查询用 `node /probe.mjs ask Orchid`。v2 增加 `autos Orchid` 简写。宿主终端需支持交互式标准输入；不要用 Ctrl+C 代替正常关机。

另测 v2 光盘交互模式：等 `/opt/autos $` 提示符出现后才发送 `id`，得到 `uid=65534(nobody) gid=65534(nobody)`；`exit` 后串口报告 `AUTOS PASS release=v2 mode=interactive` 并关机。该最小 shell 没有作业控制（`job control turned off`）；提前把命令管道输入加载器可能丢失。

`upgrade` 要求新版本名对应的槽位尚不存在。离线复制当前数据盘到新槽，先试启动新系统和副本，串口报告通过且 QEMU 正常退出后才用同目录替换切换 `current` 指针；失败时旧槽保持激活，下一次 `run` 仍选择旧槽。保留旧槽和失败副本供检查。不是在线热升级、裸机安装器、签名 OTA 或断电恢复保证；不做并发锁和槽位回收。普通安装/升级只验证首页、原生 API 和正常关机；`smoke` 另验证任务和失败路径。

## 2026-12-17 集成版

集成批量审批、内容索引、个性化和 Windows/Linux 共享契约后，重新构建并保留 `acceptance-ukdpmroy` 试验目录。最新的 `build/linux/` 产物校验值：

```text
3623f5f94cfea5002d60b1204664158a1ccf77855acd1851ac999504d04178fe  autos-v1.iso
693d48b835e48997bba670bfbf888cad7fa7903a0d957220e58a63e9cc78506c  autos-v2.iso
4a2b49241b4a64fbee5781dda7693a452fc4cb86571d076e45774c13f4a68869  autos-broken.iso (仅故障注入)
```

`autos-seed` 在来宾非 root 环境下额外执行 `/contracts.mjs`，要求出现 `AUTOS CONTRACTS PASS`。验收文件操作、任务排队与取消、重启恢复、Markdown 导出和撤销、SQLite 审计回读。无需 npm 依赖。Word 导出按需加载 `docx`，不在最小镜像中。项目 `LICENSE`、`NOTICE` 随构建进入 `/opt/autos`。

## 早期基线记录（历史值，不用于当前镜像校验）

本次 `build/linux/` 产物 SHA-256（`Get-FileHash build/linux/*.iso`）；v2 为 57,671,680 字节。源码、换行符或构建条件变化后请使用重新生成的 `.iso.sha256`，不要假定跨环境逐字节一致。

```text
dd92e2e20e74ae8266653ae3e387a7698bb606dfdbaf4d75c57d54da21247b51  autos-v1.iso
e4e826228503efb78a802a1656ffe4d2ea83c5f1c643dd3e3309241c12854fb3  autos-v2.iso
5ec1e0a6d5487938ff3e0fa08fa07eb5b20bf5f4a68f34b2418a40e3f589e996  autos-broken.iso (仅故障注入)
```

串口摘录，完整日志在本机构建目录。每步均新开 QEMU 进程，不通过宿主 HTTP 或共享目录模拟来宾。

```text
optical.log
AUTOS BOOT release=v1 kernel=6.12.122-0-virt arch=x86_64
AUTOS VOLATILE
AUTOS runtime=v22.24.0 uid=65534 sqlite=3.49.2
AUTOS GET / 200 autos_canvas
AUTOS GET /api/canvas 200 state indexed=0 folders=0
AUTOS PASS release=v1 mode=autos-check

acceptance-dlnng6oz/v1/trial.log
AUTOS FORMAT ext4
AUTOS MOUNT ext4
AUTOS POST /api/canvas 200 ask indexed=1 folders=0
AUTOS POST /api/canvas 200 pin indexed=1 folders=1
AUTOS PINNED 997bd81a65c641fa847de3f5d24e3579f8d1884c6bb8f6bd80a87e7e30ed96cb

acceptance-dlnng6oz/v1/restart.log
AUTOS POST /api/canvas 200 recall indexed=1 folders=1
AUTOS RESTORED 997bd81a65c641fa847de3f5d24e3579f8d1884c6bb8f6bd80a87e7e30ed96cb

acceptance-dlnng6oz/v2/trial.log
AUTOS BOOT release=v2 kernel=6.12.122-0-virt arch=x86_64
AUTOS RESTORED 997bd81a65c641fa847de3f5d24e3579f8d1884c6bb8f6bd80a87e7e30ed96cb
AUTOS CLI query OK
AUTOS PASS release=v2 mode=autos-recall

acceptance-dlnng6oz/broken/trial.log
AUTOS BOOT release=broken kernel=6.12.122-0-virt arch=x86_64
Error: Cannot find module '/opt/autos/server/index.js'
AUTOS FAIL

acceptance-dlnng6oz/v2/rollback.log
AUTOS BOOT release=v2 kernel=6.12.122-0-virt arch=x86_64
AUTOS POST /api/canvas 200 recall indexed=1 folders=1
AUTOS RESTORED 997bd81a65c641fa847de3f5d24e3579f8d1884c6bb8f6bd80a87e7e30ed96cb
AUTOS CLI query OK
AUTOS PASS release=v2 mode=autos-recall
```

`smoke` 用时 177 秒，退出码 0。故障试启动前后 `current` 仍为 v2，v2 数据盘 SHA-256 未变；之后再次开机验证恢复。v1、v2 的 `system.raw` 分别与相应 ISO 字节校验值一致。两份 initramfs 中各 49 个项目文件与当时工作区逐一比对一致（含并行开发中的源码，不是固定 Git 提交）。早期 304 MiB 光盘试验曾因根文件系统剩余空间不足触发 SQLite 错误；当前配置将 `/state` 单独挂载为 24 MiB 临时盘或 128 MiB 数据盘。测试只覆盖小型 Markdown 工作区。

## 镜像构成与来源

- `distribution/image.py` 读取 [Alpine 3.22.8 minirootfs](https://dl-cdn.alpinelinux.org/alpine/v3.22/releases/x86_64/) 和 [v3.22 main x86_64](https://dl-cdn.alpinelinux.org/alpine/v3.22/main/x86_64/) APK。`distribution/alpine.json` 固定每个输入文件和 SHA-256。基础包与发布方 SHA-256 核对；APK 哈希首次取自官方 HTTPS 下载，未另行验证 APK 签名。使用同一 `linux-virt` 包内核和模块，不混用旧 netboot 的模块。直接组装 newc/gzip initramfs，不执行 APK 安装脚本，新增包不登记在 apk 数据库；更新需重建。只打包项目 `package.json` 及 `server/`、`public/` 顶层 JS、HTML、CSS，不带宿主工作区、数据库、示例数据或 `node_modules`。
- [PyCdlib 1.23.0](https://pypi.org/project/pycdlib/1.23.0/) 从固定 SHA-256 的 wheel 导入，生成 ISOLINUX 6.04 El Torito + isohybrid MBR。宿主启动参数见 `distribution/vm.py`：`pc`/SeaBIOS、TCG、`-cpu max -smp 1 -m 336`，无图形、无 NIC、串口 115200。只验证该环境，不声称支持 UEFI、Secure Boot、ARM、物理机、其他磁盘控制器或硬件加速。
- [7zip-bin 5.2.0](https://registry.npmjs.org/7zip-bin/5.2.0) 的 SHA-512 对照 npm integrity；[7-Zip 25.01 x64](https://www.7-zip.org/a/7z2501-x64.exe) SHA-256 对照 [WinGet 清单](https://github.com/microsoft/winget-pkgs/blob/master/manifests/7/7zip/7zip/25.01/7zip.7zip.installer.yaml)；[QEMU Windows 20261213](https://qemu.weilnetz.de/w64/) 对照[发布方 SHA-512](https://qemu.weilnetz.de/w64/qemu-w64-setup-20261213.sha512)。固定值及 URL 在 `distribution/tools.py`。这些是宿主构建/运行工具，不打入系统镜像。
- 内核 GPL-2.0-only，Syslinux GPL-2.0-or-later，BusyBox GPL，Node MIT，其他包按各自许可。这里只交付构建配方与本机产物校验记录；对外分发镜像前需整理各包许可证、通知及对应源码等义务，参见 [Alpine aports](https://gitlab.alpinelinux.org/alpine/aports/-/tree/3.22-stable)。
