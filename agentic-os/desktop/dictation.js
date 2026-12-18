// Dictation only: no dispatch, no clipboard and no file or workspace access.
function attachDictation(api,field) {
  const mic=document.querySelector('#mic');
  const status=document.querySelector('#voice-status');
  if (!api.beginVoice) {
    mic.hidden=true;
    return ()=>{};
  }
  let active;
  function message(text='') {
    status.textContent=text;
    status.hidden=!text;
  }
  function stop(turn) {
    clearTimeout(turn.timer);
    cancelAnimationFrame(turn.animation);
    turn.audio?.close().catch(()=>{});
    mic.style.removeProperty('--volume');
    if (turn.recorder?.state==='recording') turn.recorder.stop();
    turn.stream?.getTracks().forEach(track=>track.stop());
    mic.setAttribute('aria-pressed','false');
    mic.textContent='按住说话 F8';
  }
  function meter(turn) {
    try {
      const audio=turn.audio=new AudioContext();
      const analyser=audio.createAnalyser();
      analyser.fftSize=256;
      audio.createMediaStreamSource(turn.stream).connect(analyser);
      const samples=new Float32Array(256);
      const draw=()=>{
        if (active!==turn || turn.released) return;
        analyser.getFloatTimeDomainData(samples);
        const rms=Math.sqrt(samples.reduce((total,x)=>total+x*x,0)/samples.length);
        mic.style.setProperty('--volume',`${Math.min(100,Math.round(700*rms))}%`);
        turn.animation=requestAnimationFrame(draw);
      };
      draw();
    } catch { /* Recording does not depend on the level meter. */ }
  }
  async function partial(turn) {
    if (turn.busy || turn.released || !api.previewVoice || performance.now()-turn.started<2100) return;
    turn.busy=true;
    try {
      const bytes=new Uint8Array(await new Blob(turn.parts).arrayBuffer());
      if (active!==turn || turn.released) return;
      const result=await api.previewVoice(turn.id,bytes);
      if (result.value && active===turn && !turn.released)
        message(`听写预览 · ${result.value}　/　仍在录音`);
    } finally {turn.busy=false;}
  }
  function cancel(reason='') {
    const turn=active;
    active=null;
    if (turn) {
      stop(turn);
      api.cancelVoice();
    }
    message(reason);
  }
  async function transcribe(turn) {
    if (active!==turn || !turn.released) return;
    try {
      const bytes=new Uint8Array(await new Blob(turn.parts).arrayBuffer());
      if (active!==turn) return;
      const {value,error}=await api.finishVoice(turn.id,bytes);
      if (active!==turn) return;
      if (error) return cancel(error);
      active=null;
      field.value=value;
      field.dispatchEvent(new Event('input',{bubbles:true}));
      field.focus();
      field.select();
      message('转写完成 · 请核对或修改后按回车执行');
    } catch {
      if (active===turn) cancel('本地转写失败，请重试');
    }
  }
  function release(key) {
    const turn=active;
    if (!turn || turn.key!==key || turn.released) return;
    if (!turn.recorder || performance.now()-turn.started<250) return cancel('请等待录音开始，再按住说话');
    turn.released=true;
    message('本地转写中 · 输入新内容即可取消');
    stop(turn);
  }
  async function begin(key) {
    if (active && !active.released) return;
    cancel();
    const turn=active={key,parts:[]};
    message('正在准备麦克风…');
    turn.timer=setTimeout(()=>{if (active===turn) cancel('麦克风启动超时');},5000);
    try {
      const {value,error}=await api.beginVoice();
      if (active!==turn) return;
      if (error) return cancel(error);
      turn.id=value;
      const stream=await navigator.mediaDevices.getUserMedia({audio:true,video:false});
      if (active!==turn) return stream.getTracks().forEach(track=>track.stop());
      turn.stream=stream;
      const recorder=turn.recorder=new MediaRecorder(stream,{mimeType:'audio/webm;codecs=opus',audioBitsPerSecond:32000});
      recorder.ondataavailable=e=>{
        if (active===turn) {
          turn.parts.push(e.data);
          void partial(turn).catch(()=>{});
        }
      };
      recorder.onstop=()=>transcribe(turn);
      recorder.onerror=()=>{if (active===turn) cancel('录音失败');};
      stream.getAudioTracks()[0].onended=()=>{if (active===turn && !turn.released) cancel('麦克风已断开');};
      if (api.previewVoice) recorder.start(800);
      else recorder.start();
      turn.started=performance.now();
      meter(turn);
      clearTimeout(turn.timer);
      turn.timer=setTimeout(()=>release(key),15000);
      mic.setAttribute('aria-pressed','true');
      mic.textContent='松开转写';
      message('正在录音 · 最长 15 秒 · 仅本地处理');
    } catch {
      if (active===turn) cancel('无法录音，请检查麦克风和系统权限');
    }
  }
  mic.onpointerdown=e=>{
    if (!e.isTrusted || e.button!==0 || !e.isPrimary) return;
    mic.setPointerCapture(e.pointerId);
    begin(e.pointerId);
  };
  mic.onpointerup=e=>release(e.pointerId);
  mic.onpointercancel=()=>cancel();
  mic.onlostpointercapture=e=>{if (active?.key===e.pointerId && !active.released) cancel();};
  document.addEventListener('keydown',e=>{
    if (e.code!=='F8' || !e.isTrusted || e.isComposing || document.querySelector('dialog[open]')) return;
    e.preventDefault();
    if (!e.repeat) begin('F8');
  });
  document.addEventListener('keyup',e=>{if (e.code==='F8') release('F8');});
  field.addEventListener('input',()=>cancel());
  window.addEventListener('blur',()=>cancel());
  api.onVoiceReset(()=>cancel());
  return cancel;
}
