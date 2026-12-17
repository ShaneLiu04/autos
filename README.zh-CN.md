<p align="center"><img src="docs/assets/autos.svg" width="76" alt="AutOS"></p>
<h1 align="center">AutOS · 智行 OS｜AI 原生 Agentic OS</h1>
<p align="center">
  <strong>关掉窗口，工作还在。</strong><br>
  本地优先的开源 AI 原生操作系统，理解你的工作，而不只执行指令。
</p>
<p align="center">
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-Apache--2.0-00796b" alt="Apache-2.0"></a>
  <img src="https://img.shields.io/badge/Node.js-22.13%2B-315573" alt="Node.js 22.13+">
  <img src="https://img.shields.io/badge/desktop-Windows-315573" alt="Windows 桌面">
  <img src="https://img.shields.io/badge/inference-local_CPU-00796b" alt="本地 CPU 推理">
</p>
<p align="center">
  <a href="README.md">English</a> · <strong>简体中文</strong> ·
  <a href="#快速开始">快速开始</a> · <a href="#产品演示">产品演示</a> ·
  <a href="#系统架构">系统架构</a> · <a href="#linux">Linux</a> · <a href="GUIDE.zh-CN.md">完整指南</a> · <a href="#参与贡献">参与贡献</a>
</p>

![AutOS 运行实录合成：项目画布、原片时间轴与创作室](docs/assets/hero.png)

**在 AutOS，工作的基本单位是任务，而不是应用窗口。** 桌面助手可以帮你点击按钮。AutOS 让工作在关窗后延续：问题可以重新打开，结论可以追溯到原文，后台任务能停下来等你审批，已确认的文稿修改也能撤销。

比如准备项目汇报，同一组资料可以展开为指标曲线、里程碑或可编辑的演示稿。测试表更新后，固定的查询会纳入新数据；已经引用的证据则锁定当时核对过的版本。

AutOS 将 **Skydive 式桌面交互扩展到操作系统层**，提供运行在现有系统之上的用户态环境、独立的 Linux 桌面会话和实验性虚拟机启动镜像。项目与 OpenAI 无隶属关系。

## 发展方向

目前，授权来源、固定查询和可编辑视图已接入同一工作空间。部分工作流仍需切换视图或单独配置 Java 引擎。已验证的范围见 [A01–A10 验收记录](docs/acceptance.zh-CN.md)。

**下一步：让同一个意图贯穿桌面。** 选中一份报告，要求与上月对比，再补一句“只看退化项”。系统应就地更新视图，保留证据，不扩大授权。这是下一阶段目标，尚未打通连续语音流程。

[A11–A22 发展大纲](docs/roadmap.md)围绕五个系统抽象展开：意图即进程、知识即文件系统、界面即运行时、记忆即系统状态、智能即调度资源。

## 快速开始

准备 **Node.js 22.13+** 和 npm，在仓库根目录运行：

```powershell
npm.cmd --prefix agentic-os ci
npm.cmd --prefix agentic-os run system
```

打开[统一桌面](http://127.0.0.1:7667/)，输入 **“分析星舟项目过去半年的进展”**。点击九月的低点，回到 CSV 核对 **69.8%**，再选择「关联同月资料」，查看同期会议记录。这条路径不需要 API 密钥、模型权重或 Java。

现在可以在同一个工作区打开画布、预算、媒体、创作室和可选后台任务。[控制中心](http://127.0.0.1:7667/control.html) 可设置默认布局、管理授权、查看缓存与审计记录。[统一运行说明](docs/system.md) 介绍目录配置和验收方法。下方保留的是此前版本的实录，最新导航和入口已有变化。

![从一句话到项目进展，再回到表格原行和同月纪要](docs/demos/04-sources.gif)

**从其他应用唤起。** 另开一个终端执行 `npm.cmd --prefix agentic-os run desktop -- --system`。按 `Ctrl+Alt+J`，输入“咔哒一下”，回车进入创作室。默认快捷键被占用时会尝试 `Ctrl+Alt+K`。首页、控制中心和创作室支持中英文切换。

**按住说话，核对后执行。** [配置本地语音](docs/roadmap.md#local-dictation)后，在桌面面板按 `Ctrl+O` 选择文件。按住 `F8`，等录音提示出现后说“打开当前文件”，松开即可核对或编辑文字，再按回车执行。语音在本地处理，不常驻监听。

**从上一窗口带入选中文字。** 在支持的 Windows 编辑控件中选中文字，按 `Ctrl+Alt+J` 唤起面板，再按 `Ctrl+Shift+V`，30 秒内点击「从上一窗口导入选中文字」。点击后才尝试读取一次，先预览再确认。不支持的控件可手动粘贴。

**跨应用对比，不必先保存文件。** 在[临时选区](docs/roadmap.md#temporary-selections)中，只填 A 可以查找；确认前再填 B 可以对比两段正文或两块表格区域。打开预览时会撤销上一份资料的授权。系统不监听剪贴板，不把选区加入索引。

**不上传报告，直接找退化项。** 在 Windows 桌面面板按 `Ctrl+Shift+O`，先选[基线报告](docs/metrics-baseline.md)，再选[当前报告](docs/metrics-current.md)。15 秒内点击「只看退化项」：延迟升高、吞吐下降。展开任意一项，核对两份报告的原始行。切换「只看待核对」，单独查看单位变化、新增和缺失项。

**再看发布决定改了什么。** 不必重新选文件，按 `Alt+5` 展开「发布决定」，查看从“扩大试点”到“暂停扩大试点”的两段原文。点「全部章节」可以看到，“测试环境”虽然换了位置，正文却没有变。按 `Alt+4` 回到指标视图。两个视图共用同一对本地快照，完成后按 `Esc` 清除。

面板根据当前授权和资料结构显示操作。指标对比要求表格中的指标名、单位和优化方向一致；正文对比按唯一标题匹配，不推断决策原因。已有[单份前后值报告](docs/metrics-example.md)时，使用 `Ctrl+O` 和 `Alt+4`。[格式与复验说明](docs/roadmap.md#metric-reports)

<details>
<summary><strong>按需安装：</strong>极简体验、本地模型、自己的文件与可选 Java 引擎</summary>

- **免安装体验**：单独执行 `node agentic-os/server/index.js --examples`，打开[旅行工作空间](http://127.0.0.1:7660/)。启动完整体验前先停止单独运行的服务。
- **本地模型**：先停止服务，再按需准备模型并重启。以下命令在 Windows PowerShell 和 Python 3.12 上验证。准备脚本固定模型版本并核验权重摘要。

```powershell
python -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r agentic-os\media\requirements.txt
.\.venv\Scripts\python.exe scripts\prepare-media.py
.\.venv\Scripts\python.exe scripts\prepare-writer.py
npm.cmd --prefix agentic-os run system
```

- **自己的资料**：将 `AGENTICOS_WORKSPACE` 指向允许索引的专用目录，`AGENTICOS_DATA` 指向另一个私有数据目录。执行 `node agentic-os/server/index.js --system`，不带 `--examples`。不要将整个用户目录交给索引器。
- **可选任务引擎**：后台预算审批、增强 Office/PDF 解析和检索融合依赖单独构建的 Java 运行时。没有 Java，仍可使用旅行编辑和基础项目画布。详见[安装与复现实验指南](GUIDE.zh-CN.md)。
- **端口**：tour 在一个 Node 进程中提供多个示例，使用 7660 和 7663–7666。请先停止占用这些端口的旧实例。

</details>

## 产品演示

### 记得画面，找回那句话

试试“树林里的视频说了什么”。原片没有字幕，文件名也没有提示。视觉模型从画面找到 **00:07–00:14**，语音模型独立识别出“图书馆”。点击转写，直接听原声；也可以反过来用“语音：图书馆”找画面。

![描述画面、核对声音、展开原片时间轴、按语音反查](docs/demos/05-media.gif)

[打开媒体画布](http://127.0.0.1:7667/canvas.html) · [带声音的原片](agentic-os/media-examples/C001.mp4) · [样本与验收依据](docs/media-fixtures.md)

### 让素材进入作品，保留最后一笔

在画布中引用一个片段，进入创作室打开《林间的约定》。把关键帧和时间码放入指定章节，再亲自写下结尾。作者的正文与机器转写分别保存。

![林间片段从媒体画布进入创作室，最终导出带来源的 Word](docs/demos/06-clip.gif)

[打开创作室](http://127.0.0.1:7667/studio.html) · [下载《林间的约定》](docs/demos/06-clip.docx) · [英文 Word](docs/demos/06-field-notes.docx) · [Markdown](docs/demos/06-field-notes.md)

### 更多用户操作

<details>
<summary><strong>不离开记事本：</strong>只改上限，不重复整个问题</summary>

![全局热键、文件授权、预算纠正与返回原窗口](docs/demos/02-intent.gif)

按 `Ctrl+O` 明确授权一份文件。先核对 3,000 元上限，15 秒内补一句“改成 3600”，结果从超出 400 元变成剩余 200 元。按 `Esc` 清除授权，并在系统允许时返回原窗口。

</details>

<details>
<summary><strong>先看差额再确认：</strong>布局与正文分别保留</summary>

![重排卡片、预览费用修改、重启恢复并撤销](docs/demos/01-workspace.gif)

把预算拖到第一列，然后调整住宿金额。取消预览不产生修订，确认后再撤销只会还原金额，不会打乱先前排好的布局。

</details>

<details>
<summary><strong>关掉所有窗口：</strong>回来继续审批同一个后台任务</summary>

![核对金额与执行计划，重启服务后继续同一任务](docs/demos/03-tasks.gif)

确认前可查看预算项目、金额、上限和执行步骤。另一窗口已经处理审批时，旧提示会失效。暂停中的任务可以跨 Node 重启继续，前提是原 Java 工作进程仍存活。

</details>

<details>
<summary><strong>固定问题：</strong>下次打开，自动纳入新资料</summary>

![固定语义目录、切换项目、更新数据、恢复并导出可编辑图表](docs/demos/04-brief.gif)

语义目录保存问题与时间范围。下载的 [PowerPoint 示例](docs/demos/04-brief.pptx) 则记录交付时的确切版本。

</details>

<details>
<summary><strong>选区改写与多格式交付：</strong>从素材证据到可编辑文件</summary>

![合并图表、图片和视频帧，导出后撤销来源授权](docs/demos/05-evidence.gif)

[下载带时间证据的汇报](docs/demos/05-evidence.pptx)

![选择风格样文，审阅本机模型续写，只改选中句子，撤销或采纳](docs/demos/06-writing.gif)

![恢复上次编辑的章节，调整插图顺序并导出 Word 与 Markdown](docs/demos/06-sources.gif)

</details>

实录使用隔离的示例资料和原创绘景。录制后添加了字幕与点击标记，并缩短等待时间。Windows 演示只捕获参与交互的两个窗口，省略系统文件选择器。演示数据不代表模型准确率或实际响应延迟。

## 系统架构

### 四个运行时，用户始终可以接管

**意图运行时**处理范围与纠正，**内容运行时**提供授权资料，**执行运行时**选择能力并按需等待审批，**界面运行时**把结果装配成可操作的视图。查询中途改变要求，过期响应不会覆盖已保存的画布。

[![AutOS 整体技术架构：输入、运行时、交互反馈、本地推理、状态与权限](docs/assets/runtime.zh-CN.svg)](docs/assets/runtime.zh-CN.svg)

### 语义目录跟随新资料，引用锁定原版本

表格更新后，保存的项目分析可以重新计算。视频被替换后，原来的第七秒却不能指向另一幅画面。后台准备索引和摘要，前台打开证据或导出前再次检查来源。

[![内容认知与缓存生命周期：后台增量理解、前台检索与原文核验、缓存失效](docs/assets/content.zh-CN.svg)](docs/assets/content.zh-CN.svg)

[内容层设计](docs/autos-content-design.md) · [时间语义文件系统](docs/autos-media-design.md) · [源码对照](docs/skydive-engineering.md) · [图稿生成脚本](scripts/readme-art.py)

## 本地运行边界

- **默认行为**：示例仅监听本机回环地址。SQLite 以明文保存派生内容、任务记录和修订，适合可信的单用户环境。
- **可选模型**：Chinese-CLIP 检索抽样画面，Whisper 转写语音，Qwen 生成写作提案。快速镜头可能漏检，转写可能有同音字错误，模型也可能虚构细节。发布前请核对原件。
- **权限与审计**：[批量导出](docs/export-control.md) 需要目标目录授权和当次文件清单确认；[网页资料](docs/web-sources.md) 需要逐页授权，刷新失败会标出旧快照日期。撤权不会收回已经下载的文件。
- **缓存与记忆**：内容索引与布局缓存分开。设置 `AUTOS_KV_CACHE=1` 可启用[本地写作模型的 KV 前缀复用](docs/writer-cache.md)，单工作区只留一条内存序列，空闲 120 秒后释放，不保存回答缓存。
- **能力边界**：远端文本模型需要明确配置。GPU/NPU 异构调度和 Java 进程丢失后的原任务恢复尚未实现。

## Linux

[Linux 实验镜像](docs/linux-image.md) 在 x86-64 QEMU 虚拟机中运行来宾自己的 Node 与 SQLite 服务。验收覆盖空白虚拟盘安装、查询与固定、重启恢复、升级，以及故障版本试启动失败后回到原版本。不会直接写入物理磁盘或改动宿主引导项。

[X11 桌面会话](docs/linux-session.md) 与[图形来宾试验](docs/linux-graphics.md) 已分别验证原生终端切换、真实 Chromium 画布渲染和查询落库。图形验证镜像与可安装串口版是两个不同构建，镜像不随 Apache 源码包分发。[跨系统契约](docs/linux-contracts.md) · [A01–A10 验收记录](docs/acceptance.zh-CN.md)

## 参与贡献

如果你发现某个结果与来源不一致，欢迎提供最小化的**合成样例**、操作步骤、预期结果和系统版本。请勿上传私密资料或凭据。在仓库根目录执行：

```powershell
python -m pip install pytest
python -m pytest
npm.cmd --prefix agentic-os test
npm.cmd --prefix agentic-os run check
```

[完整指南](GUIDE.zh-CN.md) 包含各模块的依赖、命令和测试方式，[录制脚本](scripts/demos/) 可复现实录。如果 AutOS 帮你完成了一件具体的工作，欢迎给本仓库点一颗 Star，或贡献一个别人也能复现的场景。

## 致谢与许可

我们借鉴了 [Opensky](https://saadkamal.github.io/opensky/) 的可中断交互思路，并把它扩展到系统状态管理：新指令可以取代未完成查询，来源变化会使旧审批失效，后台任务不依赖窗口存活。详见[工程对照](docs/skydive-engineering.md)与 [AutOS 内核契约](src/autos)。

采用 **[Apache License 2.0](LICENSE)**，允许按许可条件商用、修改和再分发。请保留适用的声明，并在修改过的文件中注明变更。署名见 [NOTICE](NOTICE)。另行获取的后端、模型权重和第三方材料遵循各自许可。
