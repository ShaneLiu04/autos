// 22 Viewer templates. Each template describes section ordering and 12-column spans.
export const TEMPLATES = [
  { no: 1, name: '默认文档', description: '标题 + 正文 + 目录的通用文档布局', order: ['markdown', 'toc'], spans: { markdown: 12, toc: 12 } },
  { no: 2, name: '个性化文档工作台', description: '左摘要 / 中正文 / 右结构·风格·来源', order: ['summary', 'keypoints', 'conclusion', 'markdown', 'toc', 'style'], spans: { summary: 3, keypoints: 3, conclusion: 3, markdown: 4, toc: 3, style: 3 } },
  { no: 3, name: '旅行计划·经典', description: '预算饼图 + 行程表 + 洞察', order: ['chart', 'table', 'insights'], spans: { chart: 6, table: 6, insights: 12 } },
  { no: 4, name: '旅行计划·预算优先', description: '预算进度置顶 + 概览表', order: ['progress', 'chart', 'table', 'insights'], spans: { progress: 12, chart: 4, table: 8, insights: 12 } },
  { no: 5, name: '旅行计划·洞察优先', description: '洞察 + 行动建议置顶', order: ['insights', 'chart', 'table'], spans: { insights: 12, chart: 6, table: 6 } },
  { no: 6, name: '旅行计划·极简', description: '单列行程 + 洞察', order: ['markdown', 'insights'], spans: { markdown: 8, insights: 4 } },
  { no: 7, name: '伦敦五日·综合', description: '概览/日程/区域分布/建议/操作区/交通/每日/预算', order: ['table', 'chart', 'insights', 'progress', 'markdown'], spans: { table: 6, chart: 4, insights: 6, progress: 3, markdown: 3 } },
  { no: 8, name: '搜索结果·知识模块', description: '知识模块卡片流 + 标签筛选', order: ['tags', 'search-modules', 'related'], spans: { tags: 12, 'search-modules': 12, related: 12 } },
  { no: 9, name: '视频语义·时间轴', description: '视频播放器 + 分段要点 + 标签', order: ['video', 'timeline', 'tags'], spans: { video: 7, timeline: 5, tags: 12 } },
  { no: 10, name: '图片语义·来源', description: '大图 + 语义说明 + 来源', order: ['image', 'summary', 'markdown'], spans: { image: 7, summary: 5, markdown: 12 } },
  { no: 11, name: '本地知识·文档生成', description: '生成文档 + 引用 + 结构', order: ['markdown', 'toc', 'sources'], spans: { markdown: 8, toc: 4, sources: 4 } },
  { no: 12, name: '表格分析·异常洞察', description: '数据表 + 异常进度 + 洞察 + 图表', order: ['table', 'progress', 'insights', 'chart'], spans: { table: 12, progress: 4, insights: 8, chart: 6 } },
  { no: 13, name: '文件编排·清单', description: '文件列表 + 预览 + 操作', order: ['file-list', 'preview', 'actions'], spans: { 'file-list': 6, preview: 6, actions: 12 } },
  { no: 14, name: '思维导图·结构', description: '目录树 + 正文', order: ['toc', 'markdown'], spans: { toc: 4, markdown: 8 } },
  { no: 15, name: '时间轴·项目进展', description: '项目时间轴 + 指标 + 证据', order: ['timeline', 'chart', 'table'], spans: { timeline: 12, chart: 6, table: 6 } },
  { no: 16, name: '对比分析', description: '左右对照 + 结论', order: ['table', 'markdown', 'insights'], spans: { table: 12, markdown: 6, insights: 6 } },
  { no: 17, name: '表单确认', description: '表单 + 说明', order: ['form', 'markdown'], spans: { form: 6, markdown: 6 } },
  { no: 18, name: '终端日志', description: '日志流 + 洞察', order: ['markdown', 'insights'], spans: { markdown: 8, insights: 4 } },
  { no: 19, name: '混合创作', description: '文档 + 图表 + 图片 + 洞察混排', order: ['markdown', 'chart', 'image', 'insights', 'table'], spans: { markdown: 6, chart: 3, image: 3, insights: 6, table: 6 } },
  { no: 20, name: '极简阅读', description: '沉浸式单栏阅读', order: ['markdown'], spans: { markdown: 12 } },
  { no: 21, name: '卡片流', description: '搜索模块/洞察卡片流', order: ['search-modules', 'insights', 'related'], spans: { 'search-modules': 12, insights: 12, related: 12 } },
  { no: 22, name: '仪表盘', description: '图表 + 进度 + 表格 + 洞察', order: ['chart', 'progress', 'table', 'insights'], spans: { chart: 4, progress: 4, table: 4, insights: 12 } },
];

export function getTemplate(no) {
  return TEMPLATES.find((t) => t.no === Number(no)) || null;
}
