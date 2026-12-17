const $ = selector => document.querySelector(selector);
const api = window.autos;
const field = $('input');
const examples = [...document.querySelectorAll('[data-command]')];
let epoch = 0;

function display(label, title, detail, lines = []) {
  $('label').textContent = label;
  $('h1').textContent = title;
  $('#detail').textContent = detail;
  $('pre').textContent = lines.join('\n');
  $('pre').scrollTop = 0;
  examples.forEach(btn => btn.classList.toggle('active',label.startsWith(btn.querySelector('em').textContent)));
}

function reset(title = '先选择一份资料') {
  epoch++;
  field.value = '';
  $('#name').textContent = '尚未授权';
  $('#forget').hidden = true;
  display('AUTOS  /  INTENT',title,'跨资料分析使用意图画布；单文件操作需选择文件。',[
    '支持 Markdown、TXT · UTF-8 · 最大 128 KiB',
    '本次授权随 Esc 返回或撤销而结束。',
    '预算分析使用工作空间的「## 预算」格式。'
  ]);
}

$('#pick').onclick = async () => {
  reset('等待选择文件');
  const token = epoch;
  const {value, error} = await api.choose();
  if (token !== epoch) return;
  if (!value) return reset(error || '已取消 · 未读取文件');
  $('#name').textContent = value;
  $('#forget').hidden = false;
  display('AUTOS  /  CONTEXT','已授权本次只读访问','选择左侧操作，或直接输入指令。',[
    '打开文件','查找 关键词','分析预算，上限 3000 元'
  ]);
  field.focus();
};

$('#forget').onclick = async () => {
  reset('已撤销授权');
  await api.clear();
};
$('#back').onclick = () => api.hide();
$('#canvas').onclick = async () => {
  const {error} = await api.canvas(field.value.trim());
  if (error) display('AUTOS  /  CANVAS','画布不可用',error);
};
$('#tasks').onclick = async () => {
  const {error} = await api.tasks();
  if (error) display('AUTOS  /  TASKS','任务中心不可用',error);
};
$('#quit').onclick = () => api.quit();

$('form').onsubmit = async event => {
  event.preventDefault();
  if (/^(?:打开创作室|咔哒一下|找回草稿|继续写作|open studio|resume writing)$/i.test(field.value.trim()))
    return $('#canvas').click();
  if ($('#forget').hidden && /项目|里程碑|趋势|知识库|检索资料|视频|图片|照片|音频|录音|画面|说了什么|语音|字幕/.test(field.value))
    return $('#canvas').click();
  const token = ++epoch;
  const {value, error} = await api.run(field.value);
  if (token !== epoch) return;
  if (error) return display('AUTOS  /  INTENT',error,'未执行其他操作');
  if (value.cleared) return reset(value.summary);
  const labels = {L1:'文件直达', L2:'本地检索', L3:'多步计算'};
  display(`${value.level}  /  ${labels[value.level]}  ·  ${value.elapsed} ms`,
    value.summary,value.method,value.lines);
};
examples.forEach(btn => {
  btn.onclick = () => {
    field.value = btn.dataset.command;
    $('form').requestSubmit();
  };
});
document.addEventListener('keydown', e => {
  if (e.isComposing || e.repeat) return;
  if (e.key === 'Escape') api.hide();
  else if (e.ctrlKey && e.key === 'Enter') $('#canvas').click();
  else if (e.ctrlKey && e.code === 'KeyO') $('#pick').click();
  else if (e.ctrlKey && e.code === 'KeyT') $('#tasks').click();
  else if (e.altKey && /^Digit[123]$/.test(e.code)) examples[Number(e.code.at(-1))-1].click();
  else if (e.ctrlKey && e.code === 'KeyD') $('#forget').click();
  else return;
  e.preventDefault();
});
api.onShow(key => {
  $('#key').textContent = key || '快捷键冲突 · 请设置 AUTOS_HOTKEY';
  field.focus();
});
api.onClear(() => reset());
reset();
