# A07 · 本地写作模型的前缀缓存

默认每次提案使用独立子进程。启动服务前设置 `AUTOS_KV_CACHE=1`，可让同一工作区的 `LocalWriter` 在进程内保留一个模型、一条 2048 token 的序列。空闲 120 秒后释放；单次请求上限 90 秒，最多生成 150 token。不同实例不共享序列。不向磁盘写入提示词、回答或序列快照。进程重启后没有命中。

每次调用都创建新的 `LlamaChatSession`，使用当前系统提示和用户输入生成完整聊天模板。`adaptStateToTokens(prefix,false)` 仅保留从头逐 token 相同的 KV，不挪用后续相同片段。生成后移除答案及最后一个提示 token，下次重新求 logits。若为生成预留空间后放不下整个提示，则从空序列开始，交给会话处理上下文压缩，不保留、不计命中。这里没有答案缓存；修改系统提示后可能仍有少量公共模板 token。

`generate({system,user}, signal)` 返回字符串；繁忙时拒绝并发调用。取消、超时和生成失败会丢弃整个子进程。`clear()` 立即作废在途请求、清空 `last` 并返回等待子进程退出的 Promise；再次调用会等旧进程退出。`close()` 还会永久禁止新请求。工作区应在来源失效或权限撤销时显式调用 `clear()`，退出时调用 `close()`；写作器本身不了解来源身份。

`stats()` 返回可序列化的快照，不含文本或 token ID：

- `enabled` 表示是否允许跨请求保留，`resident` 表示持有子进程（含启动中），`busy` 表示有在途请求。
- `calls` 是接受的请求次数，`loads` 是启动子进程次数，两者包括中途取消的尝试。`hits` 是有实测复用的成功请求数。累计计数在 `clear()` 后保留，生命周期为当前实例。
- `inputTokens`、`outputTokens` 是成功请求的 `sequence.tokenMeter` 前后差值之和。`reusedTokens` 每次最多计入实际保留的前缀长度，且不超过完整模板 token 数减一再减去本次实测输入量（下限为零）。最后一个提示 token 用于生成首个输出，在此版本不计入输入量。
- `last` 为最近成功请求的三项 token 数、`promptTokens`（模板总长度）、`hit` 与 `elapsedMs`（调用到返回结果，含可能的进程启动与模型加载，不含随后退出）。

## 实测和复现

在 `agentic-os` 下用 PowerShell 运行。常规 `node --test tests/writer-cache.test.js` 不加载模型。真实测试需要已安装的 CPU 后端及 `build/writer/qwen2.5-0.5b-instruct-q4_k_m.gguf`，按顺序执行，不并行加载模型。

```powershell
$env:AUTOS_TEST_WRITER='1'
node --test tests/writer-cache.test.js
Remove-Item Env:AUTOS_TEST_WRITER
```

2026-12-17，Windows 10.0.20348，4 核 General Purpose Processor，Node 26.3.1，node-llama-cpp 3.22.4，CPU 两线程、batch 64、mmap，seed 42、温度 0.35。一次运行的连续五次成功调用（两次模型加载；每次输出计量均为 3 token）：

1. 冷启动：模板 195，输入 194，复用 0，3688 ms。
2. 完全相同输入：模板 195，输入 0，复用 194，179 ms。
3. 仅将末尾 ORANGE 改为 PURPLE：模板 195，输入 7，复用 187，232 ms。回答随之改变。
4. 改系统提示并恢复 ORANGE：模板 189，输入 184，复用 4，1274 ms。
5. `clear()` 后重放第一条：模板 195，输入 194，复用 0，3814 ms。

测试还验证了热进程取消和隔离模式下的冷输入量。冷指新模型进程，不代表清空操作系统文件缓存；冷、热耗时差包含模型加载开销，不能全部归因于 KV。以 token 计量和实际输出为验收依据，不断言耗时。
