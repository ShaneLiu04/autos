# AutOS · 智行 OS — 本地运行时

[English](README.md) · [中文项目主页](../README.zh-CN.md)

AutOS 采用 [Apache-2.0](../LICENSE) 开源许可，署名信息见 [NOTICE](../NOTICE)。外部后端、模型权重与第三方依赖各自遵循其许可。

推荐 `npm ci` 后执行 `npm run system`，打开 [统一工作区](http://127.0.0.1:7667/) 和 [控制中心](http://127.0.0.1:7667/control.html)。再运行 `npm run desktop -- --system` 让原生面板连接同一实例。使用自有目录时执行 `node server/index.js --system`。详见[配置说明](../docs/system.md)。

`npm run studio` 进入 [7666 创作室](http://127.0.0.1:7666/)，可在右上切换语言。使用 `style/分组名/` 下的样文引导本地生成，审阅后保存新版本，或直接手工编辑。参见[启动与录制说明](../README.zh-CN.md)。

`npm run media` 启动 http://127.0.0.1:7665/ 的跨模态画布。先按[根目录说明](../README.zh-CN.md)准备 `.venv` 与模型。输入“树林里的视频说了什么”，可回放原片并引用到汇报。

`npm ci` 后运行 `npm run canvas`，打开 http://127.0.0.1:7664/ 。从“分析星舟项目过去半年的进展”开始，点指标查看来源，固定为语义目录，再生成汇报稿。可编辑 PPTX 使用 `pptxgenjs`。可选 Java 解析、排序和模型接入见[根目录使用说明](../README.md)。

Windows 桌面入口：在此目录运行 `npm run desktop`。用 `Ctrl+Alt+J` 唤起，`Ctrl+O` 选择单份资料，`Ctrl+Enter` 将输入的意图交给画布，`Esc` 撤销并返回。Electron 与 Koffi 仅用于原生入口。

`npm run tasks` 启动带任务引擎的示例服务，打开 http://127.0.0.1:7663/ 选择资料，再进入「后台任务」。先按[根目录说明](../README.md)编译 Java 适配器；桌面面板 `Ctrl+T` 可打开同一个任务中心。

`npm run examples` 启动不需要 Java 的旅行资料工作空间，打开 http://127.0.0.1:7660/ 。
`npm start` 使用真实工作区，`npm run demo` 初始化旧版演示数据；旧版工作台位于 `/index.html`。模型端点默认关闭，显式启用需 `npm start -- --enable-models`。

`npm run tour` 一次启动本机示例。7660 导向 7663 的同一份预算工作区；7664、7665、7666 使用独立的数据目录。启动前关闭占用相同端口的示例服务。未准备 Java 时，后台审批不可用。测试命令为 `npm test` 和 `npm run check`。

[用户操作实录](../docs/demos/) · [Skydive 相关项目源码对照](../docs/skydive-engineering.md)
