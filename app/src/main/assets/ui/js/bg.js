/* 背景：封面取 3 个主色，画缓慢流动的径向渐变（Apple Music 式），叠加随律动脉冲的粒子。
 * 安卓 11 没有 backdrop-filter：渐变画在很小的离屏画布上再放大，天然就是模糊效果。上限 30 帧。 */
(function () {
  var PL = window.PL;
  var cv, g, small, sg, W, H, dpr;
  var cur = [[17, 67, 80], [34, 35, 81], [11, 30, 51]];   // 当前颜色
  var from = cur.map(function (c) { return c.slice(); }), to = from, mixT = 1, mixStart = 0;
  var glow = 0, punch = 0, sparkle = 0, parts = [];

  function resize() {
    dpr = Math.min(2, window.devicePixelRatio || 1);
    W = cv.width = Math.round(innerWidth * dpr);
    H = cv.height = Math.round(innerHeight * dpr);
    monoCleared = false;
    wake();
  }

  function init() {
    cv = document.getElementById('bg'); g = cv.getContext('2d');
    small = document.createElement('canvas'); small.width = 48; small.height = 80; sg = small.getContext('2d');
    resize(); addEventListener('resize', resize);
    for (var i = 0; i < 60; i++) parts.push(newPart(true));
    document.addEventListener('visibilitychange', wake);
  }

  function newPart(anywhere) {
    return { x: Math.random(), y: anywhere ? Math.random() : 1.05, r: 0.45 + Math.random() * 1.15,
      v: 0.00025 + Math.random() * 0.0006, a: 0.15 + Math.random() * 0.45, ph: Math.random() * 6.28 };
  }

  /** 从封面取 3 个主色：缩到 16x16，按亮度/饱和度挑选，避免太暗太灰 */
  function extract(img) {
    var c = document.createElement('canvas'); c.width = c.height = 16;
    var x = c.getContext('2d'); x.drawImage(img, 0, 0, 16, 16);
    var d = x.getImageData(0, 0, 16, 16).data, px = [];
    for (var i = 0; i < d.length; i += 4) {
      var r = d[i], gg = d[i + 1], b = d[i + 2], mx = Math.max(r, gg, b), mn = Math.min(r, gg, b);
      px.push({ c: [r, gg, b], s: (mx - mn) + mx * 0.35 });
    }
    px.sort(function (a, b) { return b.s - a.s; });
    var pick = [px[0].c, px[Math.floor(px.length * 0.25)].c, px[Math.floor(px.length * 0.6)].c];
    // 封面色融入青蓝底色，白色或高饱和封面仍保留文字对比度。
    var base = [[5, 53, 65], [15, 17, 38], [22, 21, 68]];
    return pick.map(function (c, i) {
      return c.map(function (v, j) { return Math.round(base[i][j] + v * (i === 1 ? .10 : .16)); });
    });
  }

  PL.bg = {
    setCover: function (img) {
      var target = img ? extract(img) : [[30, 34, 44], [24, 28, 38], [36, 40, 52]];
      from = cur.map(function (c) { return c.slice(); }); to = target; mixT = 0; mixStart = performance.now();
      if (PL.gl) PL.gl.setCover(img, target); // 3D 主题用封面像素和主色
      wake();
    },
    state: { punch: 0, glow: 0, spark: 0, hit: 0 }
  };

  var rhythm = new PL.Rhythm(), beatDelay = 0, connected = false, sent = null;
  var gains = { off: 0, soft: .55, normal: 1, strong: 1.43 }, level = 'normal';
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
      rhythm.push(b, performance.now(), beatDelay);
    }
  });

  function lerp(a, b, t) { return a + (b - a) * t; }
  function setWrap() {
    var w = document.getElementById('cover-wrap');
    if (w) w.style.transform = 'scale(' + (1 + punch * .065).toFixed(4) + ')'; // 封面跟着低音“呼吸”
  }
  function rgba(c, a, k) { k = k || 1; return 'rgba(' + Math.round(c[0] * k) + ',' + Math.round(c[1] * k) + ',' + Math.round(c[2] * k) + ',' + a + ')'; }
  function darkBase(a) {
    var c = cur[1];
    g.fillStyle = 'rgb(' + Math.round(6 + c[0] * 0.2) + ',' + Math.round(8 + c[1] * 0.2) + ',' + Math.round(14 + c[2] * 0.25) + ')';
    g.globalAlpha = a; g.fillRect(0, 0, W, H); g.globalAlpha = 1;
  }
  function bottomShade() {
    var sh = g.createLinearGradient(0, H * 0.5, 0, H);
    sh.addColorStop(0, 'rgba(0,0,0,0)'); sh.addColorStop(1, 'rgba(0,0,0,0.5)');
    g.fillStyle = sh; g.fillRect(0, 0, W, H);
  }

  // 细光带沿屏幕边缘流动。中频决定弧度，鼓点只影响亮度，歌词和控制区保持稳定。
  function drawVeil(t) {
    var band = g.createLinearGradient(0, 0, W, 0);
    band.addColorStop(0, '#4ff6db'); band.addColorStop(.52, '#3996ec'); band.addColorStop(1, '#b596ff');
    var y = H * (.68 + .025 * Math.sin(t * .43));
    g.save();
    g.strokeStyle = band;
    for (var i = 0; i < 14; i++) {
      var p = i / 13;
      g.globalAlpha = (1 - p * .84) * (.115 + .09 * punch);
      g.lineWidth = dpr * (1 + p * 1.2);
      g.beginPath();
      g.moveTo(-.05 * W, y - H * (.085 + .055 * glow + .08 * p));
      g.bezierCurveTo(W * .24, y + H * (.19 - p * .25), W * .65, y - H * (.21 - .23 * p), W * 1.06, y + H * (.03 + .07 * glow - p * .14));
      g.stroke();
    }
    g.restore();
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
      var r = b.r * Math.min(W, H) * (1 + glow * 0.35) * (0.9 + 0.1 * Math.sin(t + b.ph));
      var gr = g.createRadialGradient(x, y, 0, x, y, r);
      gr.addColorStop(0, rgba(cur[b.c], 0.55, 1.6)); gr.addColorStop(0.7, rgba(cur[b.c], 0.18, 1.4)); gr.addColorStop(1, rgba(cur[b.c], 0, 1));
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
    orbitAngle += 0.004 * (1 + glow * 4);
    // 星体
    var pg = g.createRadialGradient(cx - R * 0.35, cy - R * 0.35, R * 0.1, cx, cy, R);
    pg.addColorStop(0, rgba(cur[0], 1, 2.2)); pg.addColorStop(0.6, rgba(cur[0], 1, 1.1)); pg.addColorStop(1, rgba(cur[2], 1, 0.5));
    var halo = g.createRadialGradient(cx, cy, R * 0.9, cx, cy, R * (1.9 + glow * 0.5));
    halo.addColorStop(0, rgba(cur[0], 0.35, 1.8)); halo.addColorStop(1, rgba(cur[0], 0, 1));
    g.fillStyle = halo; g.fillRect(0, 0, W, H);
    // 光环（后半圈 → 星体 → 前半圈）
    function ring(front) {
      g.save(); g.translate(cx, cy); g.rotate(-0.35); g.scale(1, 0.28);
      g.strokeStyle = rgba(cur[1], 0.55 + glow * 0.4, 2); g.lineWidth = (3 + glow * 4) * dpr;
      g.beginPath(); g.arc(0, 0, R * 1.7, front ? 0 : Math.PI, front ? Math.PI : 6.283); g.stroke(); g.restore();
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
    var sp = 0.004 * (1 + glow * 5);
    g.globalCompositeOperation = 'lighter';
    for (var i = 0; i < rings.length; i++) {
      var rg = rings[i];
      rg.z -= sp; if (rg.z <= 0.02) rg.z += 1;
      var r = Math.min(W, H) * 0.08 / rg.z, a = Math.min(1, (1 - rg.z) * 1.4) * (0.35 + glow * 0.6);
      g.strokeStyle = rgba(cur[i % 3], a.toFixed(3), 2.2);
      g.lineWidth = (1.2 + (1 - rg.z) * 3) * dpr;
      g.beginPath(); g.arc(cx, cy, r, 0, 6.283); g.stroke();
    }
    g.globalCompositeOperation = 'source-over';
    bottomShade();
  }

  // ---------- 星河：星星迎面飞来，律动时闪烁加速 ----------
  var monoCleared = false, stars = null;
  function drawGalaxy(t) {
    if (!stars) {
      stars = [];
      for (var i = 0; i < 220; i++) stars.push({ x: Math.random() * 2 - 1, y: Math.random() * 2 - 1, z: Math.random() });
    }
    var bgG = g.createRadialGradient(W * 0.5, H * 0.38, 0, W * 0.5, H * 0.38, Math.max(W, H) * 0.8);
    var c = cur[0];
    bgG.addColorStop(0, 'rgb(' + Math.round(10 + c[0] * 0.25) + ',' + Math.round(16 + c[1] * 0.25) + ',' + Math.round(40 + c[2] * 0.3) + ')');
    bgG.addColorStop(1, '#02030a');
    g.fillStyle = bgG; g.fillRect(0, 0, W, H);
    var cx = W / 2, cy = H * 0.4, speed = 0.0016 * (1 + glow * 5);
    g.globalCompositeOperation = 'lighter';
    for (var j = 0; j < stars.length; j++) {
      var st = stars[j];
      st.z -= speed;
      if (st.z <= 0.02) { st.x = Math.random() * 2 - 1; st.y = Math.random() * 2 - 1; st.z = 1; }
      var px = cx + st.x / st.z * W * 0.5, py = cy + st.y / st.z * H * 0.5;
      if (px < 0 || px > W || py < 0 || py > H) continue;
      var size = (1 - st.z) * 2.6 * dpr * (1 + glow * 0.8);
      var tw = 0.46 + 0.34 * Math.sin(t * 3 + j) + .38 * sparkle;
      g.fillStyle = 'rgba(210,225,255,' + Math.min(1, (1 - st.z) * tw * (0.8 + glow)).toFixed(3) + ')';
      g.fillRect(px, py, size, size);
    }
    g.globalCompositeOperation = 'source-over';
    var sh = g.createLinearGradient(0, H * 0.5, 0, H);
    sh.addColorStop(0, 'rgba(0,0,0,0)'); sh.addColorStop(1, 'rgba(0,0,0,0.5)');
    g.fillStyle = sh; g.fillRect(0, 0, W, H);
  }

  // 2D 和 3D 共用一次节拍计算与排帧。暂停后等换色完成便停帧，靠事件唤醒。
  var scheduled = false;
  function wake() {
    if (!cv || scheduled || document.hidden) return;
    scheduled = true;
    requestAnimationFrame(frame);
  }
  PL.on('_theme', updateMotion);
  PL.on('_playing', wake);
  function frame(now) {
    scheduled = false;
    if (document.hidden) return;
    var theme = PL.theme || 'flow', playing = document.body.classList.contains('playing');
    // 换歌颜色 800ms 过渡
    if (mixT < 1) {
      mixT = Math.max(0, Math.min(1, (now - mixStart) / 800));
      var e = 1 - Math.pow(1 - mixT, 3);
      cur = from.map(function (c, i) { return c.map(function (v, k) { return Math.round(lerp(v, to[i][k], e)); }); });
    }
    if (playing && enabled()) {
      var st = rhythm.step(now, gains[level]);
      PL.bg.state = st;
      punch = st.punch;
      glow = .7 * st.glow + .3 * punch;
      sparkle = st.spark;
      PL.spectrum.draw(now, st);
    } else {
      rhythm.reset(); PL.spectrum.clear();
      PL.bg.state = rhythm.state;
      punch = glow = sparkle = 0;
    }
    if (theme !== 'mono' && ((playing && enabled()) || mixT < 1)) {
      scheduled = true;
      setTimeout(function () { scheduled = false; wake(); }, playing && enabled() ? 33 : 66);
    }
    var t = now / 1000;
    var wrap0 = document.getElementById('cover-wrap');
    if (theme === 'mono') {           // 日光：不渲染任何特效，最省电
      if (!monoCleared) { g.fillStyle = '#000'; g.fillRect(0, 0, W, H); monoCleared = true; }
      if (wrap0) wrap0.style.transform = '';
      cv.style.transform = '';
      return;
    }
    monoCleared = false;
    PL.bg.state.punch = punch; PL.bg.state.glow = glow;
    if (PL.gl && PL.gl.isGl(theme)) { setWrap(); PL.gl.render(now); return; }
    // 背景：慢速漂移 + 随低音包络轻微放大（不旋转、不抖动）
    var sx = Math.sin(t * 0.08) * 6, sy = Math.sin(t * 0.06 + 1) * 5, sz = Math.sin(t * 0.04 + 2) * 0.006;
    cv.style.transform = 'translate(' + sx.toFixed(1) + 'px,' + sy.toFixed(1) + 'px) scale(' + (1.03 + sz + punch * .018).toFixed(4) + ')';
    if (theme === 'halo') { drawHalo(t); setWrap(); return; }
    if (theme === 'planet') { drawPlanet(t); setWrap(); return; }
    if (theme === 'tunnel') { drawTunnel(t); setWrap(); return; }
    if (theme === 'galaxy') { drawGalaxy(t); setWrap(); return; }

    // 1) 流动渐变（小画布）
    sg.fillStyle = 'rgb(' + cur[1].join(',') + ')'; sg.fillRect(0, 0, 48, 80);
    for (var i = 0; i < 3; i++) {
      var cx = 24 + Math.sin(t * (0.13 + i * 0.05) + i * 2) * 18;
      var cy = 40 + Math.cos(t * (0.11 + i * 0.04) + i) * 30;
      var rad = 34 + i * 6 + glow * 14;
      var gr = sg.createRadialGradient(cx, cy, 0, cx, cy, rad);
      var c = cur[i];
      gr.addColorStop(0, 'rgba(' + c.join(',') + ',0.95)');
      gr.addColorStop(1, 'rgba(' + c.join(',') + ',0)');
      sg.fillStyle = gr; sg.fillRect(0, 0, 48, 80);
    }
    g.imageSmoothingEnabled = true;
    g.drawImage(small, 0, 0, W, H);
    // 黑胶：整体再压暗，突出唱片
    if (theme === 'vinyl') { g.fillStyle = 'rgba(0,0,0,0.38)'; g.fillRect(0, 0, W, H); }
    // 底部压暗，保证控制区和歌词可读
    var sh = g.createLinearGradient(0, H * 0.45, 0, H);
    sh.addColorStop(0, 'rgba(0,0,0,0)'); sh.addColorStop(1, 'rgba(0,0,0,0.55)');
    g.fillStyle = sh; g.fillRect(0, 0, W, H);

    if (theme === 'flow') drawVeil(t);
    // 2) 粒子：慢慢上浮，律动时变亮变大（柔和，不闪烁）
    g.globalCompositeOperation = 'lighter';
    for (var j = 0; j < parts.length; j++) {
      var p = parts[j];
      p.y -= p.v * (1 + glow * 4);
      p.x += Math.sin(t * 0.6 + p.ph) * 0.0004;
      if (p.y < -0.05) parts[j] = p = newPart(false);
      var r = p.r * dpr * (1 + sparkle * .85);
      var edge = Math.pow(Math.abs(p.x - .5) * 2, 2);
      g.fillStyle = 'rgba(182,233,255,' + (p.a * (.24 + sparkle * .72) * (.32 + edge * .68)) + ')';
      g.beginPath(); g.arc(p.x * W, p.y * H, r, 0, 6.283); g.fill();
    }
    g.globalCompositeOperation = 'source-over';
    // 高频只影响粒子，鼓点只推动封面，避免全屏闪白。
    setWrap();
  }

  document.addEventListener('DOMContentLoaded', init);
})();
