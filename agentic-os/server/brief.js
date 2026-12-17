const ink = '060C17', panel = '102033', mint = '79F4D8', muted = '9FB7CE', white = 'EFFAFF';
const font = 'Microsoft YaHei';
const headings = new Map([['trend','指标趋势'],['timeline','项目里程碑'],['evidence','原始证据']]);

function clean(value, limit) {
  if (typeof value !== 'string') return '';
  const text = value.slice(0,limit*2+2).replace(/[\p{Cc}\p{Cs}\uFFFE\uFFFF]/gu,' ')
    .replace(/\s+/g,' ').trim();
  const chars = [...text];
  return chars.length>limit ? chars.slice(0,limit-1).join('')+'…' : text;
}

function row(item, trend) {
  const source = clean(item?.source,64);
  if (!source || !Number.isSafeInteger(item.line) || item.line<1 ||
      typeof item.hash!=='string' || !/^[a-f\d]{8,64}$/i.test(item.hash)) return;
  const cite = `${source} · L${item.line} · ${item.hash.slice(0,12)}`;
  const date = clean(item.date,10);
  if (trend) {
    if (/^\d{4}-\d\d(-\d\d)?$/.test(date) && Number.isFinite(item.value))
      return {cite,date,value:item.value};
  } else {
    const label = clean(item.label,120);
    if (label) return {cite,date,label};
  }
}

function paginate(sections) {
  const groups = [];
  for (const s of (Array.isArray(sections)?sections:[]).slice(0,12)) {
    if (!headings.has(s?.type) || !Array.isArray(s.items)) continue;
    const trend = s.type==='trend';
    const items = s.items.slice(0,40).map(item=>row(item,trend)).filter(Boolean);
    if (!items.length) continue;
    const size = trend?9:4;
    groups.push({type:s.type, title:clean(s.title,38) || headings.get(s.type),
      unit:trend?clean(s.unit,12):'', items, size, pages:1});
  }
  // Reserve space for every visible section before adding continuation pages.
  let remaining = 24-groups.length;
  for (let pass=1;pass<10 && remaining;pass++) {
    for (const g of groups) if (remaining && g.items.length>pass*g.size) {
      g.pages++;
      remaining--;
    }
  }
  return groups.flatMap(g=>{
    const count = Math.min(g.items.length,g.size*g.pages);
    const start = g.type==='evidence'?0:g.items.length-count;
    return Array.from({length:g.pages},(_,i)=>{
      const offset = start+i*g.size;
      const items = g.items.slice(offset,offset+g.size);
      return {...g,items,range:`${offset+1}–${offset+items.length} / ${g.items.length}`};
    });
  });
}

function text(slide, value, x,y,w,h, fontSize, color=white, bold=false, align='left') {
  slide.addText(value,{x,y,w,h,fontSize,color,bold,align,fontFace:font,lang:'zh-CN',
    margin:0,fit:'shrink',valign:'middle',paraSpaceAfter:0});
}

function rect(slide,x,y,w,h,color) {
  slide.addShape('rect',{x,y,w,h,fill:{color},line:{transparency:100}});
}

function trendSlide(slide,{items}) {
  rect(slide,.55,1.6,7.35,5.15,panel);
  // Only ISO dates and numbers enter the embedded workbook. All other input is plain slide text.
  slide.addChart('line',[{name:'指标值',labels:items.map(p=>p.date),values:items.map(p=>p.value)}],{
    x:.68,y:1.92,w:7.08,h:4.5,chartColors:[mint],lineSize:3,lineDataSymbol:'circle',
    lineDataSymbolSize:7,lineDataSymbolLineColor:mint,lineSmooth:false,
    catAxisLabelColor:muted,catAxisLabelFontSize:10,catAxisLabelPos:'low',
    valAxisLabelColor:muted,valAxisLabelFontSize:11,valGridLine:{color:'294158',size:1},
    showLegend:false,showTitle:false
  });
  items.forEach(({date,value,cite},i)=>{
    const y = 1.6+i*.57;
    text(slide,date,8.2,y,1.7,.27,12,white,true);
    text(slide,String(value),9.93,y,2.83,.27,13,mint,true,'right');
    text(slide,cite,8.2,y+.27,4.56,.26,10,muted);
  });
}

function cards(slide,{type,items}) {
  const timeline = type==='timeline';
  if (timeline && items.length>1) rect(slide,.72,1.93,.02,(items.length-1)*1.31,'32566A');
  items.forEach(({date,label,cite},i)=>{
    const y = 1.6+i*1.31;
    rect(slide,.99,y,11.78,1.2,panel);
    if (timeline) slide.addShape('ellipse',{x:.65,y:y+.25,w:.16,h:.16,fill:{color:mint},line:{transparency:100}});
    else rect(slide,.89,y,.04,1.2,mint);
    if (date) text(slide,date,1.2,y+.14,1.65,.36,14,mint,true);
    text(slide,label,date?2.99:1.2,y+.06,date?9.52:11.31,.77,16);
    text(slide,cite,1.2,y+.84,11.3,.27,11,muted);
  });
}

function mediaSlide(slide,item) {
  const {poster,source,hash,start,end,label,basis,speech}=item;
  if (poster) {
    const w=Math.min(7.2,poster.ratio*4.7), h=w/poster.ratio;
    slide.addImage({data:'data:image/jpeg;base64,'+poster.jpeg,x:.6+(7.2-w)/2,y:1.65+(4.7-h)/2,w,h});
  }
  const x=poster?8.15:.65, width=12.7-x;
  const time=item.kind==='image'?'图片':`${start.toFixed(2)} – ${end.toFixed(2)} 秒`;
  text(slide,`${clean(source,80)} · ${time}`,x,1.7,width,.6,16,mint,true);
  const origin={vision:'画面候选',speech:'语音命中',subtitle:'字幕命中',filename:'文件名命中'};
  text(slide,`${origin[basis]} · ${clean(label,90)}`,x,2.4,width,1,19,white,true);
  const cues=speech.slice(0,4).map(c=>`${c.origin==='subtitle'?'字幕':'机器转写'} ${c.start.toFixed(2)}s · ${clean(c.text,75)}`);
  if (cues.length) text(slide,cues.join('\n'),x,3.55,width,2.2,15);
  text(slide,`SHA-256 · ${hash.slice(0,12)}`,x,6,width,.3,12,muted);
}

export async function createBrief(surface) {
  const {default:PptxGenJS} = await import('pptxgenjs');
  const pptx = new PptxGenJS();
  pptx.layout = 'LAYOUT_WIDE';
  pptx.author = 'AutOS';
  pptx.title = '画布简报';
  const title = clean(surface?.title,48) || '画布简报';
  const pages = paginate(surface?.sections);
  const clips=(surface?.sections || []).filter(s=>s.type==='media').flatMap(s=>s.items).slice(0,8);
  pages.splice(24-clips.length);
  for (const clip of clips) pages.push({title:'画面与时间证据',clip});
  if (!pages.length) pages.push({title:'暂无可引用内容'});
  pages.forEach((page,i)=>{
    const slide = pptx.addSlide();
    slide.background = {color:ink};
    rect(slide,.56,.39,.36,.05,mint);
    text(slide,`AutOS   /   ${title}`,1.06,.24,11.7,.34,12,mint,true);
    text(slide,page.title,.55,.7,10.2,.68,29,white,true);
    if (page.unit) text(slide,page.unit,10.9,.82,1.86,.4,15,mint,true,'right');
    if (page.clip) mediaSlide(slide,page.clip);
    else if (page.type==='trend') trendSlide(slide,page);
    else if (page.type) cards(slide,page);
    rect(slide,.55,6.91,12.22,.012,'294158');
    if (page.type) text(slide,`${headings.get(page.type)}   ${page.range}     ·     来源文件  /  行号  /  SHA-256 前缀`,
      .55,7,10,.29,10,muted);
    text(slide,`${i+1}  /  ${pages.length}`,11.1,7,1.66,.29,11,mint,true,'right');
  });
  return pptx.write({outputType:'nodebuffer',compression:true});
}
