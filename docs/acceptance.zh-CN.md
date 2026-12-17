# AutOS · A01–A10 验收记录

验证环境：Windows Server 2022 x64，Node 26.3.1，Python 3.12，JDK 17；Linux 试验使用 Windows 上的 QEMU TCG 和隔离虚拟盘。以下是本地开发与虚拟机验收，不是生产认证。按计划更新，统一录制留在 UX 定稿后，本轮没有重录 GIF。

## 用户工作流

- **A01**　预算修改可预览、放弃、确认、重开与撤销。Windows 和 Linux 共同检查未改区块与原文逐字节不变。
- **A02**　Windows 面板支持显式授权、限时纠正和焦点归还。`--system` 使用同一入口，旧版独立示例仍可用。此轮复验的是接口、状态和窗口生命周期，没有重录 Windows 实机按键。
- **A03**　真实 Java `execute/resume` 批准与拒绝分支通过；未实现远程集群恢复。取消排队、拒绝过期审批和重复提交都有测试。Linux 最小镜像只验证未派发队列，不声称包含 Java。
- **A04**　Web 快照有启动名单与逐页同意两道条件。实际获取公开示例站点并撤销；模拟离线更新验证旧快照、同月下钻、撤权后不再命中。重命名与撤权测试覆盖文件具有稳定标识的情况。
- **A05**　8 个媒体测试通过。包括 3 张图片、3 个场景的真实模型检索与时间对齐。这是受控小样本，不是通用准确率报告。
- **A06**　续写、限定选区、重复审批、撤权和媒体文档导出测试通过。样文或引用变更会使受影响的提案失效；修改无关表格不再误删提案。
- **A07**　同一问题冷开解析 5 份，重开复用 5 份，改表后只重算 1 份。真实 CPU 写作测试：冷输入 194 token，再次输入新增计算 0，改末尾新增 7，清除后恢复 194。缓存命中不代表答案相同。参见[前缀复用说明](writer-cache.md)。
- **A08**　浏览器完成预览、拒绝、授权、写入 2 份 Markdown 与 2 份 DOCX、撤销、下载 JSONL、重启和清除偏好。390 像素视口未横向溢出。每个文件独立原子发布；进程崩溃时不保证整批原子性。

## 来宾系统

- **A09**　轻量 X11 客户端通过原生应用切换、监听服务重启、注销及跨启动恢复。独立的 Chromium 试验通过真实中文画布、原生终端、输入与查询落库、注销和监听关闭。使用 Xvfb 与来宾会话选择器，无真实用户认证或裸机显示验证。见[图形试验与真实帧](linux-graphics.md)。
- **A10**　`acceptance-ukdpmroy` 六次启动覆盖光盘、虚拟盘安装、重启、正常升级、注入缺失启动文件的错误版本、回到原版本。确认活跃槽仍为 v2、原数据盘未被失败升级更改，并再次恢复同一保存 ID。195.927 秒，退出码 0。图形试验镜像与可安装串口版是不同构建，不要将前者当作完整图形安装器。见[启动与回滚](linux-image.md)。

## 复验

```powershell
python -m pytest
.\.venv\Scripts\python.exe -m unittest discover -s agentic-os/media
node --test linux-session/session.test.mjs
node distribution/contracts.mjs
node scripts/measure-cache.mjs
python scripts/verify-control.py
npm.cmd --prefix agentic-os run check
```

准备 Java 适配器与写作模型后，若同意测试访问 `https://www.example.com/`，在单独终端执行以下严格模式。实测 Node 123 项通过，0 跳过；另有 Python 内核 188 项、Linux 会话 3 项及上述媒体 8 项。勿与虚拟机并行加载模型。

```powershell
$env:AUTOS_REQUIRE_CRAFT='1'
$env:AUTOS_TEST_WRITER='1'
$env:AUTOS_TEST_LIVE_WEB='1'
npm.cmd --prefix agentic-os test -- --test-concurrency=1 --test-timeout=180000
```

实际镜像在 `build/linux/`，不提交第三方运行时或权重。源码快照用 `python scripts/release-snapshot.py` 从已提交的树生成，禁止打入早期研究文章和原图。保留签名发布、裸机硬件兼容、生产账号隔离、NPU 调度和企业知识库 ACL 同步为独立工程问题。
