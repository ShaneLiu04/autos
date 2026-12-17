# AutOS · 功能与复现实验指南

[English](README.md) · [中文首页](README.zh-CN.md) · [创作室使用说明](docs/studio.md) · [Apache-2.0](LICENSE)

## 统一工作区与系统控制

从仓库根目录运行 `npm.cmd --prefix agentic-os ci`，再执行 `npm.cmd --prefix agentic-os run system`。访问 [7667 桌面](http://127.0.0.1:7667/)，需要原生入口时另起终端执行 `npm.cmd --prefix agentic-os run desktop -- --system`。下文原有 `tour` 和各阶段命令仍可独立体验；它们不会合并以前的个人资料或数据库。

**示例与真实文件隔离。** 示例将资料准备到 `agentic-os/build/system-examples`，SQLite 在用户目录 `.autos/system-examples`。工作区外的 `agentic-os/build/sample-exports` 是默认演示目标，初始无写入授权。自有目录请使用下列方式，不带 `--examples`。提前创建彼此不嵌套的专用目录。

```powershell
$env:AGENTICOS_WORKSPACE='D:\MyWork\Sources'
$env:AGENTICOS_DATA='D:\MyWork\State'
$env:AUTOS_EXPORT_DIR='D:\MyWork\Exports'
$env:AUTOS_WEB_URLS='["https://www.example.com/"]'
$env:AUTOS_KV_CACHE='1'
node agentic-os/server/index.js --system
```

后三项按需设置，均可省略。不要把凭据放到网址里。设置网址不代表授权抓取；设置目录不代表批准写入。

1. 在[控制中心](http://127.0.0.1:7667/control.html)切换到中文，调整趋势、时间线和证据的显示优先级。重复打开同一查询，查看内容与布局的命中数。修改单份表格，只重新解析该资料。`node scripts/measure-cache.mjs` 可在临时目录复现冷、热和单源变更实验。
2. 仅在需要时开启[本地写作前缀复用](docs/writer-cache.md)。清空 KV 会终止正在运行的写作进程；清除个性化会移除最近查询、语义目录、媒体引用、样文偏好和待审提案，不删除原文、草稿修订或审计记录。文稿引用被清除后须移除失效占位才能重新导出。
3. 在“网页来源”逐页批准允许的 HTTPS 网页，手动刷新。若刷新失败，历史内容显示为离线旧快照，同时保留上次成功时间。撤销会删除本地快照，不会主动抓取其他页面。
4. 在“批量导出”选择草稿和格式。先预览并拒绝，目录应不变；再授权目标目录、重新预览并核对清单、批准一次。不会覆盖已有文件。撤权后已有文件保留，后续批次不能写入。操作记录支持 JSONL 下载。此处只控制服务端写入，不接管浏览器下载。
5. 用 `python scripts/verify-control.py` 运行真实浏览器验收，需安装 Chrome、Playwright 与 Node 依赖。该脚本不录制动图。

### Linux 验收路径

先看[Linux 构建与回滚](docs/linux-image.md)、[X11 会话](docs/linux-session.md)、[虚拟机图形试验](docs/linux-graphics.md)和[Windows/Linux 共享契约](docs/linux-contracts.md)。构建脚本仅针对隔离的 QEMU 虚拟介质，勿将演示命令改成物理磁盘。系统源码使用 Apache-2.0；Linux、BusyBox 等各有许可，镜像未纳入源码包。

**关掉窗口，电脑应该记住什么？** AutOS 是对 Skydive 式桌面 AI 的独立探索，与 OpenAI 无隶属或合作关系。它运行在现有系统之上，让用户从一句意图出发，核对来源、批准修改、找回进度。语义目录跟随新资料，引用锁定原始版本，工作不会随窗口一起消失。

### 从用户正在做的事开始

![AutOS 实录：从记事本唤起，授权行程文件，只改预算上限，回到原窗口](docs/demos/02-intent.gif)

“这趟旅行超预算了吗？”从记事本按 `Ctrl+Alt+J` 唤起（被占用时自动尝试实录中的 `Ctrl+Alt+K`）。选一份行程文件，核对 3,000 元上限。15 秒内只要补一句“改成 3600”，结果就从超出 400 元变成剩余 200 元。按 Esc 即撤销本次文件授权并返回。

在仓库根目录执行 `npm.cmd --prefix agentic-os ci`，然后 `npm.cmd --prefix agentic-os run tour`，即可用一个 Node 进程运行示例。打开[预算工作区](http://127.0.0.1:7660/)或[项目画布](http://127.0.0.1:7664/)。Java、模型及原生面板按需单独安装启动。使用单个示例命令前先停止占用相同端口的 tour。

### A06 · 把未完成的作品接着写下去

![AutOS 创作室实录：找回断点、选择样文、本地续写、审阅、局部改写、放弃和撤销](docs/demos/06-writing.gif)

打开创作室，从带有 `[continue]`、`TODO`、`待续`、缺失正文或悬空结尾的文档开始。选择一组自己的写作样文，查看句长、第一人称、开头习惯。让本地模型续写，也可以选中一句话只改这一句。**模型只能提交提案，是否采用由你决定**。生成时按 Esc 停止，审阅时可以手改或放弃。每次确认追加一个版本，不覆盖原件。

![AutOS 中文实录：凭画面找回视频、核对原声、引用到草稿、亲自补写结尾并导出](docs/demos/06-clip.gif)

在同一服务的画布里输入“树林里的视频说了什么”，核对原声，点「引用到画布」。返回创作室后，把这个片段放进《林间的约定》。[下载中文 Word 示例](docs/demos/06-clip.docx)，检查作者补写的结尾、机器转写、视频帧、时间码和来源指纹。两种文字分开保留，不把机器转写当作人工校订稿。

<details>
<summary>更多操作：重启恢复、素材排序和双格式导出</summary>

![AutOS 创作室实录：重启后恢复章节、编排插图、导出文档、切换中文](docs/demos/06-sources.gif)

重开时找回最近编辑的章节和已采纳的样文选择。给章节添加、排序、移除图片，或从同一服务的画布引用视频时间段，再导出 [本次实录生成的 Word 文档](docs/demos/06-field-notes.docx) 和 [Markdown](docs/demos/06-field-notes.md)。图像包含来源与版本摘要，视频导出为关键帧和时间码，不打包完整视频。

</details>

实录使用真实的 Qwen CPU 推理，录制脚本通过正常界面输入、选择、审批和补写最后一句；等待已缩短，点击标记来自操作坐标。小模型可能重复、遗漏或虚构细节，请核对后再采用。画像是本地文本统计与提示词引导，不是模型微调。

#### 启动创作室

在仓库根目录运行。需要 Node.js 22.13+、Python 3.12；安装前请退出旧版 Electron。下载固定版本权重后可离线生成。

```powershell
npm.cmd --prefix agentic-os ci
python -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r agentic-os\media\requirements.txt
.\.venv\Scripts\python.exe scripts\prepare-writer.py
npm.cmd --prefix agentic-os run studio
```

打开 [本地创作室](http://127.0.0.1:7666/)，点右上角「中文」。原生入口可输入「咔哒一下」「找回草稿」或 `Open Studio`。若使用自己的资料，请自行设置 `AGENTICOS_WORKSPACE` 和独立的 `AGENTICOS_DATA`，执行 `node agentic-os/server/index.js --studio`。写作样文放在 `style/分组名/` 下，正文使用 Markdown。准备视觉和语音模型后，可经画布关联片段，详见 A05。

### 与 Skydive 开源社区的关系

我们核对了 [Open Skydive](https://valen-team.github.io/open-skydive/) 与 [Opensky](https://saadkamal.github.io/opensky/) 的公开说明和源码，独立实现了限时纠正、可中断查询和操作前的授权复核。没有打包这两个项目的代码或依赖，也不会因写作而捕获桌面。[源码对照、具体版本与测试](docs/skydive-engineering.md) · [内容空间设计与边界](docs/autos-content-design.md)

### A05 · 记得画面，就能找回那一刻

<details>
<summary>展开跨模态检索、视频回放、项目成果和模型准备</summary>

![AutOS 实录：凭描述找图、定位林间片段、听原声，再从旁白反查视频](docs/demos/05-media.gif)

**“树林里的视频说了什么？”** 在没有字幕的 `C001.mp4` 中，AutOS 用像素检索定位到 **00:07–00:14**，再取出时间重叠的人声。反过来输入 **“语音：图书馆”**，也能找到同一段，点转写即可核对原声。视觉匹配不依赖旁白；转写可能有同音字错误。展开时间轴可在原片三个场景之间跳转。

### 把片段带进工作成果

![AutOS 实录：素材引用跨重启恢复、与项目指标合并、核验媒体汇报、撤销来源授权](docs/demos/05-evidence.gif)

选择图片或视频片段，点击「引用到画布」，再输入“分析远行项目进展”和“生成汇报稿”。[下载实际生成的 PowerPoint](docs/demos/05-evidence.pptx)：原生可编辑图表与图片、视频关键帧、时间码、机器转写和来源版本同在一份文件中。导出的是静态证据，不嵌入完整视频。

**语义目录跟随新资料，引用锁定旧版本。** 替换视频不会把旧的第七秒自动指向新画面；撤权后旧链接与引用失效。已下载副本无法远程撤回。演示使用[原创程序绘景与合成人声](docs/media-fixtures.md)，文件名不含答案，GIF 本身静音。详细说明见[时间语义文件系统设计](docs/autos-media-design.md)。

<details>
<summary>启动 A05、使用自己的照片和视频、复现验证</summary>

在仓库根目录运行，实测 Windows、Python 3.12、Node.js 26、CPU。首次下载模型需要联网，模型不随仓库分发；未安装 npm 依赖时先退出旧版 Electron 再执行 `npm.cmd --prefix agentic-os ci`。

```powershell
python -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r agentic-os\media\requirements.txt
.\.venv\Scripts\python.exe scripts\prepare-media.py
npm.cmd --prefix agentic-os run media
```

打开 [媒体画布](http://127.0.0.1:7665/)，等右上角显示 `媒体 4/4`。新版 Electron 入口也会把带“视频”“照片”“字幕”等意图交给这个画布。可试“海边的灯塔照片”“湖边的雪山照片”“画面：城市夜景”“语音：图书馆”“文件名：C001”。同名 SRT/VTT 可通过“字幕：关键词”检索，单独标明来源。使用自有资料时：

```powershell
$env:AGENTICOS_WORKSPACE='D:\MyProject\Sources'
$env:AGENTICOS_DATA='D:\MyProject\MediaIndex'
node agentic-os/server/index.js --media
```

该目录内的 A04 文档和媒体共享画布。启动即允许本地索引，务必选择专用目录。默认不上传媒体。示例使用 `~/.autos/media-examples` 存放 SQLite。非默认 Python 环境可设置 `AUTOS_PYTHON` 指向解释器。语音默认中文，可在启动前设置 `AUTOS_ASR_LANGUAGE=auto`。

- [Chinese-CLIP 量化权重](https://huggingface.co/Xenova/chinese-clip-vit-base-patch16) 用于图片和抽帧向量；[faster-whisper tiny](https://huggingface.co/Systran/faster-whisper-tiny) 识别人声。准备脚本固定版本、核验权重 SHA-256 并拆分编码器。模型及依赖适用各自的许可，不因本项目而重新授权。
- 支持常用本地图片、视频和音频，每份最多 256 MiB，音视频最多 30 分钟，最多约 240 个采样点。快速镜头可能漏检。相似度不是置信概率；**不等于自由视觉问答、动作理解、说话人识别或环境声音分类**。模型缺失或无法解码时看「数据源」降级提示，文件名命中不会伪装成视觉命中。
- 复现实录需要 Chrome。下列命令不重新绘制样本，使用已有文件；实录会重建本节的两段 GIF 和示例汇报。

```powershell
.\.venv\Scripts\python.exe scripts\prepare-media.py --verify
.\.venv\Scripts\python.exe -m unittest discover -s agentic-os/media
.\.venv\Scripts\python.exe -m pip install playwright python-pptx
.\.venv\Scripts\python.exe scripts\demos\05-media.py
```

</details>

</details>

### A04 · 从一句意图到多源工作空间

<details>
<summary>展开多源资料实录、语义目录、可编辑简报和组件说明</summary>

![AutOS 实录：半年指标、里程碑、同月原始资料、外部变化与授权撤销](docs/demos/04-sources.gif)

输入 **“分析星舟项目过去半年的进展”**。画布从测试表、两份会议纪要、知识库导出和网页快照中选择相关资料。点击九月的 **69.8%**，先核对 CSV 原行，再点「关联同月资料」查看同期决策。相关不等于因果，系统保留原文供你判断。

试试“只看指标趋势”“只看这个项目的里程碑”“恢复全景”。修改测试表，受影响的内容自动更新；撤销表格授权后，曲线消失，独立的纪要仍可阅读。同项目、同指标、同单位、同日期存在不同值时，争议点退出曲线，回到证据列表核对。

### 固定目标，交付成果

![AutOS 实录：固定语义目录、切换项目、重启后纳入新数据、导出带原生图表的 PPTX](docs/demos/04-brief.gif)

**语义目录保存查询，不保存旧答案。** 固定目标，切换到另一个项目，再打开原目录。AutOS 使用当前授权和最新资料重建画布。输入“生成汇报稿”，在同一画布核对图表、时间线、证据，下载带原生图表、可编辑工作簿及逐条引用的 [PowerPoint 示例](docs/demos/04-brief.pptx)。

两段演示均使用隔离的虚构资料。录制脚本先把 12 月指标从 86.4 改成 89.7，再改为 91.2，以验证增量更新和导出版本。示例 PPTX 使用最后一版。数字不是模型实测成绩。

#### 运行 A04

在仓库根目录，使用 Node.js 22.13+。桌面进程运行时请先退出，再执行 `npm ci`。

```powershell
npm.cmd --prefix agentic-os ci
npm.cmd --prefix agentic-os run canvas
```

打开 [意图画布](http://127.0.0.1:7664/)。可在另一终端运行 `npm.cmd --prefix agentic-os run desktop`，按 **Ctrl+Alt+J** 唤起，再按 **Ctrl+Enter** 传入意图。不会传递 A02 的临时文件授权。麦克风只尝试设备端中文听写，不支持时提供键盘提示。

<details>
<summary>真实资料、任务引擎增强、复现实录和能力边界</summary>

- **基础模式**：FTS5、字词哈希向量、有限同义词、时间与项目关系、规则布局。支持 UTF-8 Markdown、TXT、CSV、TSV、JSONL、保存的 HTML、SRT/VTT 字幕。每份文本最多 1 MiB，最多提取约 4,000 个事实；不是实时网页、音视频或图像理解。
- **任务引擎增强**：按 A03 说明准备本地 Java 生产类，再运行 `python scripts/prepare-craft.py D:\AutOS-Runtime`，旧版用户也需重新编译。启用 AutOS RRF、PDF/DOCX 提取、Apache POI 读取 XLSX 缓存值（各 8 MiB 以内）。不做 OCR 和公式重算。数据源面板显示实际路径及解析失败状态。没有 Java 仍能运行基础模式。
- **自有工作区**：指定允许索引的专用目录，另设独立的本地数据目录。启动即授权扫描普通文件；排除链接、隐藏项及 `private`、`secrets`、`机密` 等目录。正文和派生数据保存在本地 SQLite，不是加密存储。画布撤权不修改源文件，也不撤回此前导出的文件。

```powershell
$env:AGENTICOS_WORKSPACE='D:\MyProject\Sources'
$env:AGENTICOS_DATA='D:\MyProject\AutOSData'
node agentic-os/server/index.js --canvas
```

工作区格式参考 [五份样例](agentic-os/canvas-examples/)：会议文件首部写 `项目：项目名`，事件以 `YYYY-MM-DD` 开头；指标表包含 `项目,日期,命中率(%)` 等列；知识库 JSONL 每行含 `project`、`date`、`content`。示例按 2026 年 12 月归档，自有目录用实际日期。

**模型默认关闭。** 自有目录额外传入 `--enable-models` 后，若配置对应模型，用户意图可送至分类和布局端点，文件名、摘要、正文前段及查询可送至向量端点。只在确认数据可发往该端点后使用。组件类型、数值、来源、权限和导出仍由运行时校验。没有接入推理 KV 缓存或在线企业知识库。

实录复现需要 Windows、Chrome、Python 3.11+ 和已经编译的任务引擎适配器。脚本操作真实浏览器，用 Python 读取下载的 PPTX 并核对数据。会重建本节的两段 GIF 和示例文件。

```powershell
python -m pip install playwright pillow python-pptx
python scripts/demos/04-sources.py
```

</details>

</details>

### A03 · 窗口关闭，任务继续

<details>
<summary>展开真实 Craft Engine 调度、审批恢复实录与 Java 构建说明</summary>

![AutOS 实录：提交杭州预算核对，关闭窗口、重启服务，批准同一任务，下载并核对报告，再拒绝另一任务](docs/demos/03-tasks.gif)

在工作空间打开 `杭州.md`，点「后台任务」，把预算上限设为 3,000 元。提交后关闭窗口，任务引擎会在后台完成规划并等待审批。重新打开时可以看到 **同一个 Craft ID** 和 7 个步骤。批准后即使再次关窗，原 Java 进程也会继续核对，交付合计 3,400 元、超出 400 元的报告。点击「事件记录」查看审批和执行轨迹。「拒绝」会结束该任务，不触发重新规划。

**当前边界**：这是本机单用户的真实 Craft Engine 联调，首个任务类型是预算核对。直接调用 Java `execute` / `resume`，不需要运行 Spring Boot、Redis、MySQL 或模型服务。使用模板规划和本地计算，不是通用多智能体执行，也未接入远程 Craft REST 服务。任务可以跨窗口和 Node 服务重启继续，前提是对应 Java 进程仍存活；不承诺机器重启后原进程可恢复。

#### 快速启动

在仓库根目录运行。需要 Node.js 22.13+、Python 3.11+、JDK 17 及本地已构建的兼容 Java 引擎（实测 `9d1c11d`）。仅使用可信的生产类和依赖。若本机已有任务引擎的 `backend/target/classes` 和 Maven `CraftEngineHelpersTest` 测试报告：

```powershell
python scripts/prepare-craft.py D:\AutOS-Runtime
npm.cmd --prefix agentic-os run tasks
```

打开 [示例工作空间](http://127.0.0.1:7663/) 选一份资料，再进入[任务中心](http://127.0.0.1:7663/tasks.html)。示例服务与 A01 共用本机示例修订。新版 A02 面板也可按 **Ctrl + T** 打开 7663 端口的独立任务窗口；升级后须先退出旧版桌面进程再启动。此操作清除面板内临时文件授权，任务中心只使用 A01 当前资料，不接收 A02 的临时快照。

<details>
<summary>首次构建、任务恢复与真实联调验收</summary>

若没有既有构建，可在你有权使用的任务引擎副本中用 Maven 生成运行时依赖清单，再编译本仓库的适配器：

```powershell
$runtime = 'D:\AutOS-Runtime'
$cp = Join-Path $env:TEMP 'autos-runtime.txt'
mvn.cmd -f "$runtime\backend\pom.xml" compile dependency:build-classpath "-Dmdep.outputFile=$cp" "-DincludeScope=runtime"
python scripts/prepare-craft.py $runtime --classpath $cp
```

编译输出及机器相关的绝对路径位于未提交的 `agentic-os/build/craft/`。移动任务引擎、升级 Java 依赖或更换机器后重新编译。自己的工作区请设置 `AGENTICOS_WORKSPACE`、`AGENTICOS_DATA` 两个独立目录并运行 `node agentic-os/server/index.js --craft`，不要同时为不同工作区复用同一数据目录。

- **复用分工**：A01 提供当前修订、预算解析与 SQLite。任务引擎提供协作模式、异步线程池、`AutoPlanner`、`DagScheduler`、人工暂停与 `LoopEngine`。AutOS 为 `CraftRecorder`、共享记忆和执行器提供单机适配，按依赖顺序完成 6 层 7 步，不执行模型生成的代码或外部工具。
- **审批范围**：规划前只给引擎固定的任务类型。批准时和交付给执行器前再次检查源摘要和修订，只发送项目名、金额及上限。文件变化后需拒绝旧计划并重新提交。原文不回写。
- **调度边界**：最多 12 项未完成任务、2 个并行工作进程，等待审批也占用名额，30 分钟未决定则过期。排队可取消；审批只处理一次。失联、异常编号或缺少交付物标为「待核对」，不会自动重放。先核对台账再决定是否重新提交。
- **本地数据**：SQLite `autos_jobs` 保存状态与报告，同一数据目录的 `craft-jobs/` 保存进程事件和产物。示例数据位于 `~/.autos/examples/`。仅用于受信任的本机用户环境，不提供多租户隔离或加密存储。

实录在 Windows 上使用 Chrome、Playwright 和 Pillow。脚本在临时工作区关闭全部浏览器上下文，检查无人在线时的 `PAUSED`，重启 Node，复核 PID、Craft ID、状态顺序、下载文件、拒绝分支与原文一致性。GIF 为真实工作区关键帧，省略重启等待，底部为步骤说明。

```powershell
python -m pip install playwright pillow
$env:AUTOS_REQUIRE_CRAFT='1'
npm.cmd --prefix agentic-os test
python scripts/demos/03-tasks.py
```

未编译适配器时，普通 Node 回归会跳过依赖 Java 的集成测试；上述严格模式下缺少引擎会直接失败。

</details>

</details>

### A02 · 在其他应用中唤起 AutOS

<details>
<summary>展开 Windows 原生入口实录、快捷键及安装说明</summary>

在记事本里按 **Ctrl + Alt + J**，无需打开浏览器或复制全文。按 **Ctrl + O** 明确选择当前资料，AutOS 只读取这一份文件的快照。按 **Esc** 隐藏面板、清除授权并尝试把焦点还给原窗口；面板仍在后台，点击「退出」才结束进程。

- **L1 · 文件直达**：`打开文件` 查看本次授权的原文。
- **L2 · 本地检索**：`查找 龙井` 定位到第 5 行，可换成其他关键词。
- **L3 · 多步计算**：`分析预算，上限 3000 元` 提取各项、排序、计算占比并比较上限。杭州示例共 ¥3,400，超出 ¥400。执行路径与本地处理耗时在结果上方显示。

三个预设分别对应 **Alt + 1 / 2 / 3**，也可以直接输入指令。**Ctrl + D** 撤销授权；取消重新选择同样会清空原授权。支持单个普通 UTF-8 `.md`、`.txt` 文件，最大 128 KiB；预算分析要求下文的 A01 资料格式。外部文件变化后需重新选择。不读取其他应用的选区、剪贴板或窗口正文，不将文件写入 A01 数据库。

**Windows 启动**（仓库根目录、Node.js 22.13+，第一次需要下载 Electron）：

```powershell
npm.cmd --prefix agentic-os ci
npm.cmd --prefix agentic-os run desktop
```

示例文件：[杭州.md](agentic-os/examples/杭州.md) · [苏州.md](agentic-os/examples/苏州.md)。只在后台启动可追加 `-- --background`。快捷键被占用时会尝试 `Ctrl+Alt+K`，以面板显示为准。可在启动前设置 `$env:AUTOS_HOTKEY='Ctrl+Alt+U'`；若所有候选键均不可用，面板会显示冲突提示，再次运行启动命令可唤起现有实例。原窗口已关闭或系统拒绝焦点切换时不能保证返回。

桌面端使用 Electron 窗口生命周期、隔离预加载与沙箱配置，接入本仓库的 `IntentRuntime` 及 A01 预算解析。**三级均为本地确定性操作**，不是模型推理或 Craft 后台编排。已验证 Windows 交互式桌面；原生入口与 A01 服务独立运行，无需先启动 Web 端。详见[系统架构](docs/system.md)。

<details>
<summary>复现 A02 实录与焦点测试</summary>

使用 Windows 经典记事本和可交互的未锁定桌面，确保 `Ctrl+Alt+J` 或 `Ctrl+Alt+K` 可用。录制期间不要切换前台窗口。完成上面的 npm 安装后运行：

```powershell
python -m pip install "pillow>=12.3" pywin32
python scripts/demos/02-intent.py
```

脚本使用临时资料及独立 Electron 配置，向演示窗口发送实际按键，检查取消、重新授权、路由、两次返回焦点、再次唤起时的拒绝和原文件一致性。GIF 按实际位置合成两个演示窗口的客户区抓帧，附按键说明，省略系统选择器和等待时间，不截取整个桌面。生成位置：`docs/demos/02-intent.gif`。

</details>

</details>

### A01 · 从本地文件到可恢复的工作空间

<details>
<summary>展开工作空间实录：拖动、修改、恢复与撤销</summary>

![AutOS 实录：打开杭州行程，拖动卡片，只改住宿预算，重启服务恢复，再撤销](docs/demos/01-workspace.gif)

打开杭州资料 → 把预算拖到第一列 → 输入「只把住宿预算改为 1800 元」→ 核对新旧金额和合计差额 → 确认后合计从 ¥3,400 变为 ¥3,800。按 Esc 放弃预览不会写入修订。实录还验证了重启恢复和撤销后排序不变。原始 Markdown 始终未被改写。

</details>

**目前交付的是用户态工作空间、原生意图入口和本地后台任务调度，不是可启动镜像。**

### 许可与授权范围

AutOS 采用 [Apache License 2.0](LICENSE)，可按许可条款商用、修改和再分发。分发时请附带许可证，保留适用的声明，标明修改过的文件，并按要求提供 [NOTICE](NOTICE) 中的署名信息。可选任务引擎后端、模型权重和其他第三方组件仍按各自许可使用。历史版本以对应版本中的许可证为准。

### 运行 A01 工作空间

需要 Node.js 22.13+（含 `node:sqlite`），无需安装 npm 依赖。在仓库根目录运行：

```powershell
node agentic-os/server/index.js --examples
```

打开 [AutOS](http://127.0.0.1:7660/)，选择 `杭州.md` 或 `苏州.md`。拖动标题或聚焦后按左右键排序。示例修订保存在用户目录的 `.autos/examples/cognitive.db`。关闭网页不会终止服务；在终端按 Ctrl+C 停止。旧版工作台保留在 `/index.html`。

使用自己的文件：把 [示例](agentic-os/examples/) 的副本放入 `agentic-os/workspace/`，去掉 `--examples` 启动。默认数据库在 `agentic-os/data/`。可用 `AGENTICOS_WORKSPACE` 和 `AGENTICOS_DATA` 指定两个独立目录。沿用旧版后台索引，**请只选择允许被本地索引的专用目录**。服务仅绑定本机，默认关闭模型端点；只有显式传入 `--enable-models` 才允许传统工作台及后台索引使用配置的模型，示例模式始终关闭。

输入约定：根目录下不超过 128 KiB 的 UTF-8 `.md`，一个 `# 标题`、2–12 个不同的 `## 区块`，其中 `## 预算` 每行形如 `- 住宿：1400 元`。仅支持现有项目的非负整数金额修改，不识别的意图不会执行。外部原文变更时需确认重新载入，历史修订保留在 SQLite，不能跨原文版本撤销。此阶段不提供通用 Markdown 编辑或回写。

### 复现 A01 实录与运行回归

Python 3.11+，已安装 Chrome（Edge 可设置 `$env:AUTOS_BROWSER='msedge'`）。录制会创建临时工作区，校验两份资料、恢复、撤销及原文件一致性，成功后重建上面的 GIF。

```powershell
python -m pip install playwright pillow pytest
python scripts/demos/01-workspace.py
python -m pytest
npm --prefix agentic-os test
npm --prefix agentic-os run check
```

下方为保留的 AutOS Python 内核与既有行为契约，和当前 Node 工作区分别运行。

## AutOS Python 内核（兼容保留）

纯标准库、无 LLM 依赖的完整确定性栈：Surface 内核 + 安全 Workspace + 多源融合
+ 织者端口 + 三级语义路由 + 双缓存 + 风格画像 + 价值报告。每一次编织都是
`RUNTIME.*` 事件、都落 JSONL 账本。

```python
from autos.app import AutOSApp
from autos.events.bus import EventBus
from autos.report import render_value_report

app = AutOSApp("s-001", EventBus())
surface = app.open_source(doc_markdown, "plans/travel.md")
app.reweave_section("actions", "prepend=预算提示：400 磅")  # 指令驱动，隔离保护
app.handle_intent("打开浏览器")      # L1 旧世界逃生舱 → LEGACY.HANDOFF
app.handle_intent("查找昨天的资料")  # L2 轻量意图
app.handle_intent("融合报税与政策")  # L3 复杂意图
summary = app.finish()
print(render_value_report(read_events(ledger.path)))  # 每个数字背后都有事件
```

端到端演示：`python scripts/demo_session.py`

## 永不破坏的契约（每条都有测试锚定）

| 契约 | 含义 |
|---|---|
| 编辑隔离 | `/section-id` 局部重织后，未触及区块逐字节不变（分水岭不变量） |
| 往返等价 | `weave(render(s)) == s`——Surface 永远可退回纯 Markdown 文件（旧世界退路） |
| 事件有序 | `SESSION.STARTED` 先行、`TOOL.*` 配对闭合、`SESSION.FINISHED` 收尾 |
| 可解释 | 每个 Section 强制携带 provenance（来源 + 生成方式） |
| 皆可证明 | 每次 act 皆事件、皆落账本，会话以 `SessionSummary` 收束 |

## 结构

```
src/autos/
  events/bus.py       # RUNTIME 事件流 + 顺序不变量 + JSON 行
  surface/schema.py   # Section / SurfaceSchema / Provenance（12 栅格）
  surface/grid.py     # 栅格行装填
  surface/weave.py    # tp 标记 Markdown → SurfaceSchema
  surface/render.py   # SurfaceSchema → 确定性 Markdown
  surface/edit.py     # SectionPatch + apply_patch + verify_isolation
  workspace/store.py  # 根约束安全文件域（穿越/绝对路径拒绝）
  workspace/tools.py  # autos_safe_workspace_* 工具，调用即事件对
  fusion/context.py   # 多源融合上下文（provenance 保留，确定性装配）
  agents/weaver.py    # SectionWeaver 端口 + RuleWeaver 确定性语法
  intent/bar.py       # /open /render /section 意图词表
  intent/router.py    # 三级语义路由 L1 规则/L2 轻量/L3 复杂 + 旧世界逃生舱
  cache/info.py       # 信息缓存：按模型版本结构化失效（升级即不可见）
  cache/viewer.py     # Viewer 缓存：签名→模板（1..22）复用，越生成越快
  profile/style.py    # 风格画像：本地样本→模板规范/不推荐项/对齐建议
  ledger/ledger.py    # JSONL 账本 + SessionSummary 价值摘要
  report.py           # 价值报告：账本事件的确定性投影
  app.py              # AutOSApp 会话编排（handle_intent / reweave_section）
```

## 门禁

Python ≥3.11，纯标准库；测试使用 `pytest`，静态检查使用 `ruff check src tests` 与 `mypy`。

## 路线

- **M1**（done）：Surface 内核 —— V3+V4 闭环（局部重织 + 事件流 + 账本）
- **M2**（done）：安全 Workspace + 事件化工具 + 多源融合 + SectionWeaver 织者端口（确定性种子，LLM 即插即换）
- **M3**（done）：三级语义路由 L1 规则 / L2 轻量 / L3 复杂 + 自由意图 + 旧世界逃生舱（复杂度压倒便宜度：链式意图跳过 L2）
- **M4**（done）：双缓存 —— 信息缓存按模型版本结构化失效（升级即不可见）；Viewer 缓存签名→模板复用；风格画像从本地样本确定性导出
- **M5**（done）：价值报告 —— 账本事件的确定性投影，报告声称的每个数字背后都有一个事件
- **M6**（next）：opencode LLM 织者接入 —— 同一 SectionWeaver 端口、同一隔离不变量、同一事件流，只换实现
