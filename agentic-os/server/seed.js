import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

function pad(n) {
  return String(n).padStart(2, '0');
}

const HANGZHOU = `# 杭州西湖与十里琅珰旅行计划

副题：基于 Markdown 内容的旅行行程规划与预算可视化面板

## 预算构成分析

总预算 2000 元，预算分配：

- 高铁：600 元
- 住宿：700 元
- 交通：150 元
- 餐饮：350 元
- 门票：120 元
- 应急：80 元

## DAY 1 行程安排

| 时间 | 安排 |
| --- | --- |
| 09:30 | 高铁抵达·杭州东站 |
| 11:00 | 杨公堤慢行·曲院风荷 |
| 13:00 | 午餐·茅家埠 |
| 14:30 | 西湖群山观景·龙井路 |
| 17:30 | 日落散步·北山街 |

## DAY 2 行程安排

- 08:30 十里琅珰徒步入口（龙井村）
- 10:30 五云山观景台
- 12:00 云栖竹径午餐
- 15:00 返程

## 行程关键洞察

- Day 2 徒步强度较高（10.5km，爬升520m），请务必携带登山杖；
- 夏季午后雷雨风险高，已准备室内备选方案（中国茶叶博物馆）；
- 预算控制在2000元以内，餐饮与住宿占比最高；
- 茶园石阶路段湿滑，建议穿着专业防滑徒步鞋。

操作建议：查看天气预报、预订高铁票、导出旅行清单。
`;

const LONDON = `旅行计划 - 伦敦
副题：伦敦五日游行程规划与交通策略概览

目的地: 伦敦
天数: 5天
住宿偏好: South Bank / King's Cross
交通方式: Contactless 刷卡

日程表
Day 1 抵达，大英博物馆，Covent Garden
Day 2 西敏寺，大本钟，白金汉宫，音乐剧
Day 3 伦敦塔，塔桥，博罗市场，泰晤士河漫步
Day 4 格林威治一日游
Day 5 自由购物，Regent Street，Soho

行程重点区域
文化地标 45
休闲购物 25
自然景观 15
交通枢纽 15

旅行建议
优先选择地铁10分钟内可达的酒店以提升出行效率；
机场往返建议优先使用 Elizabeth line 减少换乘压力；
Day 2 音乐剧建议提前预订门票；
Contactless 支付比 Oyster 更便捷，无需额外购卡。

操作区
片段1 旅行计划 - 伦敦
片段2 时间：2026年9月21日至9月26日
片段3 住宿区域：South Bank 或 King's Cross 附近，优先
片段4 行程安排

交通策略
交通与住宿：支付 Contactless、机场线 Elizabeth、住宿地铁沿线。

每日安排
Day 1 博物馆 / Day 2 西敏寺 / Day 3 塔桥 / Day 4 格林威治

预算进度
住宿 52000
餐饮 22000
交通 16000
门票 18000
`;

const HARNESS = `# Harness工程：Agent时代真正的系统竞争力

## 问题定义：为什么模型能力不等于系统能力

模型能力不等于系统能力，复杂任务的成功依赖于外部环境的支撑而非仅靠 Prompt。Agent 系统的核心竞争力在于 Harness（运行环境），它通过约束与激励机制将模型智能转化为稳定的生产力。

## 从Prompt工程走向Harness工程

工程化的角色正从“编写代码”转向“设计环境”，通过架构约束和反馈机制引导 Agent 自主工作。优秀的 Harness 应具备可观测、可替换和可演化特性，需随模型能力的提升动态调整。

## Harness的六层架构设计

\`\`\`text
1. 目标与策略层
2. 上下文与记忆层
3. 规划与执行层
4. 工具与运行环境层
5. 验证与权限控制层
6. 反馈与演进层
\`\`\`

Harness 包含目标策略、记忆、规划、工具、验证及反馈六层架构，共同保障执行稳定性。

## 范式转移：Harness如何重塑软件工程

过去我们关注模型参数与提示词技巧，如今更重要的是把模型放进一个可观测、可回滚、可验证的运行环境。上下文膨胀、轨迹与反馈、Agent-first 成为新的工程关键词。

## 选题建议：如何构建可演化的Agent系统

从最小闭环开始：先建立内容理解与检索的认知缓存，再让 Agent 在受控工具与确认机制下执行，最后引入 Surface 动态生成界面。

## 结语：Harness是Agent时代的基础设施

不要试图用 Prompt 解决所有问题，应通过构建可演进的 Harness 环境来弥补模型的局限性。

## 方案：运行环境的三条约束

一是可观测：所有工具调用、路由决策与区块更新都进入 RUNTIME 事件流；二是可回滚：每次 Surface 更新保留版本与局部寻址 ID；三是可验证：约束与反馈以断言形式固化在 Harness 中。

## References

- OpenAI Skydive, 2026
- AutOS: Intent-driven, Content-centric, Generative OS
`;

const PHOTO = `# 照片来源

hiking-highlands-glencoe.jpg：格伦科（Glencoe）行程的示意插画，画面为雪山、树林与湖面，并非实地照片。
lighthouse.jpg：海岸灯塔示意插画。
sky.jpg：热气球与沙丘示意插画。

tower-bridge-2016.jpg：伦敦塔桥，适合伦敦行程中的地标打卡。
edinburgh-aerial-castle.jpg：爱丁堡城堡航拍。
glencoe-valley.jpg：格伦科山谷，云雾缭绕。
edinburgh-castle.jpg：爱丁堡城堡近景。
`;

const FOREST = `# 在森林中行走

视频素材播放中，标签：自然 / 户外 / 森林。

片段 1（3s）：行走向前
片段 2（7s）：看到一条小路
片段 3（8s）：穿过小路
片段 4（11s）：走到小溪边

关键帧：森林小径、逆光树影、溪流；关键人物：1。

视频讲述了一个人在森林中沿着小径向前行走，先看到一条小路，随后穿过小路，最后走到小溪边的过程。
`;

const SEARCH = `# 搜索：OpenClaw和Hermes Agent的爆火，是炒作还是AI Coding能力的真正落地？

来源：知乎

1. 知乎 · 4080 赞同 · 62 评论：OpenClaw 和 Hermes 的爆发，本质是 AI Coding 第一次真正从“代码补全”走到“软件交付”。它们把「模型 + Harness」放在同一个壳里，用极强的工程约束让模型能连续工作几十分钟。
2. 知乎 · 5382 赞同 · 154 评论：真正值得问的不是“是不是炒作”，而是“为什么是现在”。当模型能稳定产出一个完整可运行的项目，围绕它的工具链、部署链、账号体系就会被一次性重构。
3. 知乎 · 1455 赞同 · 41 评论：Hermes Agent 把「记忆 / 技能 / 工具调用」做成了一套稳定接口，这才是它能反复复用的关键。
4. 知乎 · 964 赞同 · 28 评论：很多人把 OpenClaw 当作一个应用来用，但它更像一个运行时。
5. 知乎 · 632 赞同 · 17 评论：一个真正好用的 Agent，核心不在于模型多强，而在于 Harness 是否足够健壮。
6. 知乎 · 587 赞同 · 12 评论：从 0 到 1 写一个完整的小项目已经是过去式，现在的竞争点在「长期维护」。
7. 知乎 · 512 赞同 · 9 评论：OpenClaw 和 Hermes 让「非工程师也能交付软件」成为可能。
8. 知乎 · 468 赞同 · 21 评论：81% 的被访开发者认为，未来一年内 Harness 工程能力将比模型能力更能决定产品上限。

相关问题推荐：OpenClaw 的架构设计、Hermes Agent 的记忆机制、Harness 工程的六层架构。
`;

const CSV = `日期,项目,金额,类别
2026-09-01,住宿,52000,差旅
2026-09-02,餐饮,22000,差旅
2026-09-03,交通,16000,差旅
2026-09-04,门票,18000,差旅
2026-09-05,设备采购,480000,资本
2026-09-06,住宿,52000,差旅
2026-09-07,餐饮,-3000,退款
2026-09-08,市场活动,260000,运营
2026-09-09,住宿,999999,差旅
`;

function styleSamples() {
  const out = {};
  const diaries = [
    '今天雨下了一整天，山里的云压得很低。爬到半山腰的时候腿有点酸，但溪水声让人安静下来。果然，慢慢走才有意思吧。',
    '傍晚在湖边走了很久。风把树叶吹得沙沙响，晚饭吃了片儿川。明天还要去徒步，先记到这里吧。',
    '早晨六点就醒了，窗外有鸟叫。泡了杯茶，把上周的照片整理了一遍。有点累，也挺满足。',
    '地铁上人很多，耳机里放着老歌。突然想起小时候的夏天，冰棍、竹席和午后的雷阵雨。',
    '周末去了趟书店，翻到一本讲城市的旧书。回来路上买了两只梨，秋天好像真的到了吧。',
    '夜里写了几行字，又删掉。窗外很安静，只有远处偶尔经过的车声。该睡了，明天还要早起。',
  ];
  const works = [
    '目标：完成 AgenticOS 内核原型。进展：Intent Runtime 与 Content Runtime 已联调通过。风险：后台理解队列占用内存偏高。下一步：补充缓存失效策略与压测。',
    '结论：Surface Runtime 采用 UI Schema 驱动、区块寻址更新。取舍：不引入重前端框架，优先保证离线可运行与可验证性。验收：局部编辑其余区块字节不变。',
    '会议纪要：确认内容认知库包含原始文件、FTS5 索引、摘要、结构化知识与 Agent Memory 五类表示。行动项：本周完成索引增量同步。',
    '复盘：路由缓存命中率决定了交互时延。L1 覆盖高频规则，L2 走轻量分类，L3 才唤醒完整 Agent。需要监控每一级的回退率。',
    '进展同步：知识关联模块完成初版，支持事实抽取与来源追溯。问题：模型升级后旧 Embedding 需要重新计算，暂以 model 字段标记失效。',
    '方案评审：权限继承按原始文件 ACL 传播到派生数据；写操作必须经过用户确认并记录审计。',
    '周报：完成渐进式理解队列，空闲时处理未理解文件，前台查询不阻塞。下周计划：补充视频片段级检索。',
    '决策：模板库固定 22 套，编号对外可见，便于验证模板复用与 Viewer 缓存收益。',
  ];
  const blogs = [
    '先给结论：模型能力不等于系统能力，真正拉开差距的是 Harness。承认未决之处，再展开论证与取舍，最后回到验收标准。',
    '结论先行：操作系统正在从应用集合演进为 AI 原生内容空间。本文讨论意图入口、内容认知缓存与动态界面三层变化，并给出可复现的实现路径。',
    '不要试图用 Prompt 解决所有问题。构建可演进的 Harness 环境，让约束与反馈成为系统的一部分，这是工程视角的基本判断。',
    '观点：数据在进入系统时就应该逐步进入 AI 的认知空间。等待提问再解析，是延迟与成本的双重浪费。',
    '本文给出一个可验证的主张：软件能力与软件界面可以解耦。运行时提供稳定组件，AI 负责决定结构与交互逻辑。',
    '结论：未来的 OS 之争发生在谁拥有用户意图、谁组织数字内容、谁决定交互界面三个层面。背景与约束、方案、取舍、验收，缺一不可。',
  ];
  diaries.forEach((content, i) => {
    out[`style/日记/日记-${pad(i + 1)}.md`] = `# 日记 ${pad(i + 1)}\n\n${content}\n`;
  });
  works.forEach((content, i) => {
    out[`style/工作/工作-${pad(i + 1)}.md`] = `# 工作记录 ${pad(i + 1)}\n\n${content}\n`;
  });
  blogs.forEach((content, i) => {
    out[`style/博客/博客-${pad(i + 1)}.md`] = `# 技术博客 ${pad(i + 1)}\n\n${content}\n`;
  });
  return out;
}

export function workspaceFixtures() {
  return {
    'travel/杭州西湖与十里琅珰旅行计划.md': HANGZHOU,
    'travel/旅行计划-伦敦.txt': LONDON,
    'docs/Harness.md': HARNESS,
    'photo/照片来源.md': PHOTO,
    'video/在森林中行走.md': FOREST,
    'search/openclaw-hermes-知乎.md': SEARCH,
    'budget/测试数据.csv': CSV,
    'drafts/未完成速写.md': `# 山中\n\n两笔弧线画出山的轮廓，文字写着「山中」。\n\nTODO：待续，远处云雾还没写完\n`,
    ...styleSamples(),
  };
}

export function seedWorkspace(workspaceDir) {
  fs.mkdirSync(workspaceDir, { recursive: true });
  const fixtures = workspaceFixtures();
  let created = 0;
  for (const [rel, content] of Object.entries(fixtures)) {
    const target = path.join(workspaceDir, rel);
    if (!fs.existsSync(target)) {
      fs.mkdirSync(path.dirname(target), { recursive: true });
      fs.writeFileSync(target, content, 'utf8');
      created += 1;
    }
  }
  // Use only the original artwork shipped with the public A05 fixtures.
  for (const [asset,name] of [['P002','hiking-highlands-glencoe'],['P001','lighthouse'],['P003','sky']]) {
    const src=fileURLToPath(new URL(`../media-examples/${asset}.jpg`,import.meta.url));
    const target=path.join(workspaceDir,'photo',name+'.jpg');
    if (!fs.existsSync(target)) {
      fs.copyFileSync(src,target,fs.constants.COPYFILE_EXCL);
      created++;
    }
  }
  return created;
}
