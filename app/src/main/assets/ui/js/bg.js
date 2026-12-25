/* 背景从封面提取低饱和明暗层次，叠加随律动脉冲的粒子。
 * 安卓 11 没有 backdrop-filter：渐变画在很小的离屏画布上再放大，天然就是模糊效果。上限 30 帧。 */
(function () {
  var PL = window.PL;
  var cv, g, small, sg, smallShade, fullShade, wrapEl, offEl, W, H, dpr;
  var lastWrapTf = '', lastCvTf = '';
  var cur = PL.coverPalette();   // 当前颜色
  var from = cur.map(function (c) { return c.slice(); }), to = from, mixT = 1, mixStart = 0;
  var glow = 0, punch = 0, beat = 0, ambient = 0, sparkle = 0, parts = [], lastStepAt = 0;

  function resize() {
    // 柔焦渐变背景按 1 倍 CSS 分辨率渲染，由 GPU 硬件合成放大，像素填充量减少 75%（4 倍吞吐）且视觉无损
    dpr = 1;
    W = cv.width = Math.max(1, Math.round(innerWidth));
    H = cv.height = Math.max(1, Math.round(innerHeight));
    fullShade = g.createLinearGradient(0, H * 0.5, 0, H);
    fullShade.addColorStop(0, 'rgba(0,0,0,0)');
    fullShade.addColorStop(1, 'rgba(0,0,0,0.5)');
    monoCleared = false;
    wake();
  }

  function init() {
    cv = document.getElementById('bg'); g = cv.getContext('2d');
    wrapEl = document.getElementById('cover-wrap');
    offEl = document.getElementById('offline');
    small = document.createElement('canvas'); small.width = 48; small.height = 80; sg = small.getContext('2d');
    smallShade = sg.createLinearGradient(0, 36, 0, 80);
    smallShade.addColorStop(0, 'rgba(0,0,0,0)');
    smallShade.addColorStop(1, 'rgba(0,0,0,0.55)');
    resize(); addEventListener('resize', resize);
    for (var i = 0; i < 60; i++) parts.push(newPart(true));
    document.addEventListener('visibilitychange', wake);
  }

  function newPart(anywhere) {
    return { x: Math.random(), y: anywhere ? Math.random() : 1.05, r: 0.45 + Math.random() * 1.15,
      v: 0.00025 + Math.random() * 0.0006, a: 0.15 + Math.random() * 0.45, ph: Math.random() * 6.28 };
  }

  function extract(img) {
    var c = document.createElement('canvas'); c.width = c.height = 16;
    var x = c.getContext('2d'); x.drawImage(img, 0, 0, 16, 16);
    return PL.coverPalette(x.getImageData(0, 0, 16, 16).data);
  }

  PL.bg = {
    setCover: function (img) {
      var target = img ? extract(img) : PL.coverPalette();
      from = cur.map(function (c) { return c.slice(); }); to = target; mixT = 0; mixStart = performance.now();
      if (PL.gl) PL.gl.setCover(img, target); // 3D 主题用封面像素和主色
      wake();
    },
    state: { punch: 0, glow: 0, spark: 0, hit: 0 }
  };

  var rhythm = new PL.Rhythm(), beatDelay = 0, connected = false, sent = null;
  var gains = { off: 0, soft: .55, normal: 1, strong: 1.43 }, level = 'normal';
  var beatScales = { off: 0, soft: .45, normal: .85, strong: 1.25 };
  var lastStatus = '', statusTimer = 0, controlTimer = 0;
  try {
    beatDelay = Math.min(600, Math.max(0, +localStorage.getItem('pl-beatdelay') || 0));
    var saved = localStorage.getItem('pl-motion');
    if (Object.prototype.hasOwnProperty.call(gains, saved)) level = saved;
  } catch (e) {}
  PL.beatDelay = function (d) {
    beatDelay = d === 0 ? 0 : Math.max(0, Math.min(600, beatDelay + d));
    rhythm.reset();
    try { localStorage.setItem('pl-beatdelay', String(beatDelay)); } catch (e) {}
    return beatDelay;
  };
  PL.getBeatDelay = function () { return beatDelay; };
  function enabled() { return level !== 'off' && PL.theme !== 'mono'; }
  function status() {
    var now = performance.now();
    var label = PL.theme === 'mono' ? '日光主题采用静态黑底，已暂停律动' :
      level === 'off' ? '律动已关闭，背景保持静止' :
      !connected ? '连接主手机后可接收音乐频谱' :
      !document.body.classList.contains('playing') ? '播放音乐时显示实时频谱' :
      now - rhythm.lastPacket > 1500 ? '未收到频谱，请检查主手机的律动权限' :
      now - rhythm.lastSound > 1600 ? '已收到频谱，当前信号很弱' :
      PL.hasNative ? '正在跟随主手机的实时频谱' : '演示频谱 · 120 BPM';
    if (label !== lastStatus) {
      document.getElementById('beat-status').textContent = label;
      lastStatus = label;
    }
  }
  function updateMotion() {
    var active = enabled();
    document.body.classList.toggle('still', !active);
    document.body.classList.toggle('has-spectrum', active);
    document.querySelectorAll('[data-motion]').forEach(function (el) {
      el.classList.toggle('on', el.dataset.motion === level);
      el.setAttribute('aria-pressed', String(el.dataset.motion === level));
      el.disabled = PL.theme === 'mono';
    });
    if (!active) { rhythm.reset(); PL.spectrum.clear(); }
    // 旧主机忽略该命令。快速切主题时只发送最后一次选择。
    clearTimeout(controlTimer);
    controlTimer = setTimeout(function () {
      if (connected && PL.hasNative && sent !== active) {
        PL.send({ t: 'cmd', c: 'spectrum', enabled: active });
        sent = active;
      }
    }, 100);
    status(); wake();
  }
  document.addEventListener('DOMContentLoaded', function () {
    document.querySelectorAll('[data-motion]').forEach(function (el) {
      el.addEventListener('click', function () {
        level = el.dataset.motion;
        try { localStorage.setItem('pl-motion', level); } catch (e) {}
        updateMotion();
      });
    });
  });
  PL.on('_settings', function (open) {
    clearInterval(statusTimer);
    if (open) { status(); statusTimer = setInterval(status, 750); }
  });
  PL.on('conn', function (m) {
    if (connected !== !!m.up) { sent = null; connected = !!m.up; rhythm.reset(); updateMotion(); }
  });
  PL.on('_track', function () { rhythm.reset(); PL.spectrum.clear(); });
  PL.on('beat', function (b) {
    if (connected && enabled() && !document.hidden && document.body.classList.contains('playing')) {
      var wasIdle = performance.now() - rhythm.lastPacket > 800;
      rhythm.push(b, performance.now(), beatDelay);
      if (wasIdle) wake();
    }
  });

  function lerp(a, b, t) { return a + (b - a) * t; }
  function setWrap() {
    var w = wrapEl || (wrapEl = document.getElementById('cover-wrap'));
    if (!w) return;
    // 仅在清晰鼓点时给封面轻微、丝滑的弹性呼吸；普通人声段保持稳定不抖动
    var bump = Math.min(0.055, beat * 0.042);
    var tf = bump > 0.0005 ? 'scale(' + (1 + bump).toFixed(4) + ')' : '';
    if (tf !== lastWrapTf) { w.style.transform = tf; lastWrapTf = tf; }
  }
  function rgba(c, a, k) { k = k || 1; return 'rgba(' + Math.round(c[0] * k) + ',' + Math.round(c[1] * k) + ',' + Math.round(c[2] * k) + ',' + a + ')'; }
  function darkBase(a) {
    var c = cur[1];
    g.fillStyle = 'rgb(' + Math.round(6 + c[0] * 0.2) + ',' + Math.round(8 + c[1] * 0.2) + ',' + Math.round(14 + c[2] * 0.25) + ')';
    g.globalAlpha = a; g.fillRect(0, 0, W, H); g.globalAlpha = 1;
  }
  function bottomShade() {
    g.fillStyle = fullShade; g.fillRect(0, 0, W, H);
  }

  // ---------- 光晕：大颗柔焦光斑漂浮，鼓点时膨胀 ----------
  var bokeh = null;
  function drawHalo(t) {
    if (!bokeh) { bokeh = []; for (var i = 0; i < 16; i++) bokeh.push({ x: Math.random(), y: Math.random(), r: 0.06 + Math.random() * 0.14, s: 0.2 + Math.random() * 0.6, c: i % 3, ph: Math.random() * 6 }); }
    darkBase(1);
    g.globalCompositeOperation = 'lighter';
    for (var i = 0; i < bokeh.length; i++) {
      var b = bokeh[i];
      var x = (b.x + Math.sin(t * 0.05 * b.s + b.ph) * 0.08) * W, y = (b.y + Math.cos(t * 0.04 * b.s + b.ph) * 0.06) * H;
      var r = b.r * Math.min(W, H) * (1 + ambient * 0.16 + beat * 0.24) * (0.92 + 0.08 * Math.sin(t * 0.8 + b.ph));
      var gr = g.createRadialGradient(x, y, 0, x, y, r);
      var a0 = Math.min(0.72, 0.45 + ambient * 0.1 + beat * 0.14);
      gr.addColorStop(0, rgba(cur[b.c], a0, 1.55)); gr.addColorStop(0.7, rgba(cur[b.c], 0.16 + beat * 0.05, 1.35)); gr.addColorStop(1, rgba(cur[b.c], 0, 1));
      g.fillStyle = gr; g.beginPath(); g.arc(x, y, r, 0, 6.283); g.fill();
    }
    g.globalCompositeOperation = 'source-over';
    bottomShade();
  }

  // ---------- 行星：发光行星 + 光环 + 环绕粒子，节拍时轨道加速、光环脉动 ----------
  var orbit = null, orbitAngle = 0;
  function drawPlanet(t) {
    if (!orbit) { orbit = []; for (var i = 0; i < 140; i++) orbit.push({ a: Math.random() * 6.283, rr: 0.8 + Math.random() * 0.7, sp: 0.6 + Math.random(), sz: 0.6 + Math.random() * 1.6 }); }
    darkBase(1);
    var cx = W * 0.78, cy = H * 0.74, R = Math.min(W, H) * 0.13; // 放在右下空白处，不压住标题和按钮
    orbitAngle += 0.004 * (1 + ambient * 1.6 + beat * 5.2);
    // 星体
    var pg = g.createRadialGradient(cx - R * 0.35, cy - R * 0.35, R * 0.1, cx, cy, R);
    pg.addColorStop(0, rgba(cur[0], 1, 2.2)); pg.addColorStop(0.6, rgba(cur[0], 1, 1.1)); pg.addColorStop(1, rgba(cur[2], 1, 0.5));
    var halo = g.createRadialGradient(cx, cy, R * 0.9, cx, cy, R * (1.85 + ambient * 0.25 + beat * 0.45));
    halo.addColorStop(0, rgba(cur[0], Math.min(0.58, 0.3 + beat * 0.16), 1.7)); halo.addColorStop(1, rgba(cur[0], 0, 1));
    g.fillStyle = halo; g.fillRect(0, 0, W, H);
    // 光环（后半圈 → 星体 → 前半圈）
    function ring(front) {
      g.save(); g.translate(cx, cy); g.rotate(-0.35); g.scale(1, 0.28);
      g.strokeStyle = rgba(cur[1], Math.min(0.92, 0.5 + ambient * 0.18 + beat * 0.25), 2); g.lineWidth = (2.8 + ambient * 1.5 + beat * 3.2) * dpr;
      g.beginPath(); g.arc(0, 0, R * (1.7 + beat * 0.06), front ? 0 : Math.PI, front ? Math.PI : 6.283); g.stroke(); g.restore();
    }
    ring(false);
    g.fillStyle = pg; g.beginPath(); g.arc(cx, cy, R, 0, 6.283); g.fill();
    ring(true);
    // 环绕粒子
    g.globalCompositeOperation = 'lighter';
    for (var i = 0; i < orbit.length; i++) {
      var o = orbit[i], a = o.a + orbitAngle * o.sp, rr = R * 2.2 * o.rr;
      var x = cx + Math.cos(a) * rr * 1.6, y = cy + Math.sin(a) * rr * 0.55 + Math.cos(a) * rr * 0.25;
      g.fillStyle = 'rgba(255,255,255,' + (0.35 + glow * 0.5).toFixed(2) + ')';
      g.fillRect(x, y, o.sz * dpr * (1 + glow), o.sz * dpr * (1 + glow));
    }
    g.globalCompositeOperation = 'source-over';
    bottomShade();
  }

  // ---------- 隧道：光环迎面冲来，节拍时加速并闪一下 ----------
  var rings = null;
  function drawTunnel(t) {
    if (!rings) { rings = []; for (var i = 0; i < 18; i++) rings.push({ z: i / 18 }); }
    g.fillStyle = 'rgba(2,3,8,0.55)'; g.fillRect(0, 0, W, H);
    var cx = W / 2 + Math.sin(t * 0.3) * W * 0.04, cy = H * 0.42 + Math.cos(t * 0.25) * H * 0.03;
    var sp = 0.0038 * (1 + ambient * 1.8 + beat * 6.5);
    g.globalCompositeOperation = 'lighter';
    for (var i = 0; i < rings.length; i++) {
      var rg = rings[i];
      rg.z -= sp; if (rg.z <= 0.02) rg.z += 1;
      var r = Math.min(W, H) * 0.08 / rg.z;
      var a = Math.min(0.9, (1 - rg.z) * 1.35) * (0.32 + ambient * 0.25 + beat * 0.28);
      g.strokeStyle = rgba(cur[i % 3], a.toFixed(3), 2.0);
      g.lineWidth = (1.2 + (1 - rg.z) * 2.8) * (1 + beat * 0.35) * dpr;
      g.beginPath(); g.arc(cx, cy, r, 0, 6.283); g.stroke();
    }
    g.globalCompositeOperation = 'source-over';
    bottomShade();
  }

  // ---------- 星河：平时深邃平稳滑行，仅在清晰重鼓时丝滑加速推进，绝不抽搐闪烁 ----------
  var monoCleared = false, stars = null;
  function drawGalaxy(t) {
    if (!stars) {
      stars = [];
      for (var i = 0; i < 200; i++) stars.push({ x: Math.random() * 2 - 1, y: Math.random() * 2 - 1, z: Math.random() });
    }
    var cx = W * 0.5, cy = H * 0.4;
    var bgG = g.createRadialGradient(cx, cy, 0, cx, cy, Math.max(W, H) * 0.8);
    var c = cur[0], boost = 1 + ambient * 0.18 + beat * 0.28;
    bgG.addColorStop(0, 'rgb(' + Math.min(72, Math.round((10 + c[0] * 0.24) * boost)) + ',' +
      Math.min(82, Math.round((16 + c[1] * 0.24) * boost)) + ',' +
      Math.min(108, Math.round((38 + c[2] * 0.28) * boost)) + ')');
    bgG.addColorStop(1, '#02030a');
    g.fillStyle = bgG; g.fillRect(0, 0, W, H);
    // 速度积分推进：平时柔和巡航，真鼓点瞬间丝滑提速再自然滑行减速
    var speed = 0.0014 * (1 + ambient * 1.4 + beat * 5.2);
    g.globalCompositeOperation = 'lighter';
    for (var j = 0; j < stars.length; j++) {
      var st = stars[j];
      st.z -= speed;
      if (st.z <= 0.02) { st.x = Math.random() * 2 - 1; st.y = Math.random() * 2 - 1; st.z = 1; }
      var px = cx + st.x / st.z * W * 0.5, py = cy + st.y / st.z * H * 0.5;
      if (px < 0 || px > W || py < 0 || py > H) continue;
      var depth = 1 - st.z;
      var size = depth * 2.4 * dpr * (1 + beat * 0.35);
      var tw = 0.52 + 0.28 * Math.sin(t * 2.2 + j);
      var alpha = Math.min(0.95, depth * tw * (0.76 + ambient * 0.24 + beat * 0.32));
      g.fillStyle = 'rgba(214,228,255,' + alpha.toFixed(3) + ')';
      g.fillRect(px, py, size, size);
    }
    g.globalCompositeOperation = 'source-over';
    bottomShade();
  }

  // 2D 和 3D 共用一次节拍计算与排帧。暂停后等换色完成便停帧，无频谱信号时自动降频省电。
  var scheduled = false;
  function wake() {
    if (!cv || scheduled || document.hidden) return;
    scheduled = true;
    requestAnimationFrame(frame);
  }
  PL.on('_theme', updateMotion);
  PL.on('_playing', wake);
  PL.on('conn', wake);
  function frame(now) {
    scheduled = false;
    if (document.hidden) return;
    var offlineOpaque = offEl && offEl.classList.contains('show') && !offEl.classList.contains('linked');
    var theme = PL.theme || 'flow', playing = document.body.classList.contains('playing');
    // 换歌颜色 800ms 过渡
    if (mixT < 1) {
      mixT = Math.max(0, Math.min(1, (now - mixStart) / 800));
      var e = 1 - Math.pow(1 - mixT, 3);
      cur = from.map(function (c, i) { return c.map(function (v, k) { return Math.round(lerp(v, to[i][k], e)); }); });
    }
    var dtMs = lastStepAt ? Math.max(1, Math.min(160, now - lastStepAt)) : 33;
    lastStepAt = now;
    if (playing && enabled() && !offlineOpaque) {
      var st = rhythm.step(now, gains[level]);
      PL.bg.state = st;
      punch = st.punch;
      glow = st.glow;
      sparkle = st.spark;
      // 分离两路包络：ambient 极平滑缓慢跟随曲段氛围；beat 仅响应经确认的清晰重鼓（绝不随普通声音抽搐）
      var ambTarget = Math.min(1, st.glow * 0.85 + st.punch * 0.15);
      var ambTau = ambTarget > ambient ? 420 : 760;
      ambient += (ambTarget - ambient) * (1 - Math.exp(-dtMs / ambTau));
      var beatTarget = Math.min(1.25, st.hit * beatScales[level]);
      var beatTau = beatTarget > beat ? 32 : 240;
      beat += (beatTarget - beat) * (1 - Math.exp(-dtMs / beatTau));
      if (beat < 0.002) beat = 0;
      PL.spectrum.draw(now, st);
    } else {
      rhythm.reset(); PL.spectrum.clear();
      PL.bg.state = rhythm.state;
      punch = beat = ambient = glow = sparkle = 0;
    }
    if (theme !== 'mono' && !offlineOpaque && ((playing && enabled()) || mixT < 1)) {
      var hasAudioBeat = now - rhythm.lastPacket <= 800 || beat > 0.01 || ambient > 0.01;
      var delay = playing && enabled() ? (hasAudioBeat ? 33 : 88) : 66;
      scheduled = true;
      setTimeout(function () { scheduled = false; wake(); }, delay);
    }
    var t = now / 1000;
    if (theme === 'mono') {           // 日光：不渲染任何特效，最省电
      if (!monoCleared) { g.fillStyle = '#000'; g.fillRect(0, 0, W, H); monoCleared = true; }
      if (wrapEl && lastWrapTf) { wrapEl.style.transform = ''; lastWrapTf = ''; }
      if (lastCvTf) { cv.style.transform = ''; lastCvTf = ''; }
      return;
    }
    if (offlineOpaque && mixT >= 1) return;
    monoCleared = false;
    PL.bg.state.punch = punch; PL.bg.state.glow = glow;
    PL.bg.state.beat = beat; PL.bg.state.ambient = ambient;
    if (PL.gl && PL.gl.isGl(theme)) { setWrap(); PL.gl.render(now); return; }
    // 背景画布保持沉稳缓流：彻底去掉音频驱动的整屏缩放，杜绝画面抽搐感
    var sx = Math.sin(t * 0.07) * 5, sy = Math.sin(t * 0.05 + 1) * 4;
    var cvTf = 'translate(' + sx.toFixed(1) + 'px,' + sy.toFixed(1) + 'px) scale(1.03)';
    if (cvTf !== lastCvTf) { cv.style.transform = cvTf; lastCvTf = cvTf; }
    if (theme === 'halo') { drawHalo(t); setWrap(); return; }
    if (theme === 'planet') { drawPlanet(t); setWrap(); return; }
    if (theme === 'tunnel') { drawTunnel(t); setWrap(); return; }
    if (theme === 'galaxy') { drawGalaxy(t); setWrap(); return; }

    // 1) 流动渐变 + 黑胶压暗 + 底部暗角在 48x80 离屏小画布一次性合成：平时柔和流动，重鼓时缓慢呼吸舒展
    sg.fillStyle = 'rgb(' + cur[1].join(',') + ')'; sg.fillRect(0, 0, 48, 80);
    for (var i = 0; i < 3; i++) {
      var cx = [13, 25, 40][i] + Math.sin(t * (.11 + i * .025) + i * 2) * 9;
      var cy = [8, 68, 18][i] + Math.cos(t * (.08 + i * .03) + i) * 12;
      var rad = 38 + i * 4 + ambient * 7 + beat * 11;
      var gr = sg.createRadialGradient(cx, cy, 0, cx, cy, rad);
      var c = cur[i];
      gr.addColorStop(0, 'rgba(' + c.join(',') + ',0.95)');
      gr.addColorStop(1, 'rgba(' + c.join(',') + ',0)');
      sg.fillStyle = gr; sg.fillRect(0, 0, 48, 80);
    }
    if (theme === 'vinyl') { sg.fillStyle = 'rgba(0,0,0,0.38)'; sg.fillRect(0, 0, 48, 80); }
    sg.fillStyle = smallShade; sg.fillRect(0, 0, 48, 80);
    g.imageSmoothingEnabled = true;
    g.drawImage(small, 0, 0, W, H);

    // 2) 粒子：平时优雅慢浮，仅在真鼓点时平滑提速
    g.globalCompositeOperation = 'lighter';
    for (var j = 0; j < parts.length; j++) {
      var p = parts[j];
      p.y -= p.v * (1 + ambient * 1.6 + beat * 5.5);
      p.x += Math.sin(t * 0.5 + p.ph) * 0.00035;
      if (p.y < -0.05) parts[j] = p = newPart(false);
      var r = p.r * dpr * (1 + ambient * .3 + beat * .45);
      var edge = Math.pow(Math.abs(p.x - .5) * 2, 2);
      g.fillStyle = 'rgba(252,250,247,' + Math.min(0.8, p.a * (.16 + ambient * .22 + beat * .28) * (.35 + edge * .65)) + ')';
      g.beginPath(); g.arc(p.x * W, p.y * H, r, 0, 6.283); g.fill();
    }
    g.globalCompositeOperation = 'source-over';
    // 高频只影响粒子，鼓点只推动封面，避免全屏闪白。
    setWrap();
  }

  document.addEventListener('DOMContentLoaded', init);
})();
