/* 音乐页：封面卡片、歌词滚动、进度、控制按钮、来源切换；以及全局手势（左右切歌、上下翻页）。 */
(function () {
  var PL = window.PL, L = PL.lyrics;
  var $ = function (id) { return document.getElementById(id); };

  var st = null;                 // 最近一次 state
  var basePos = 0, baseAt = 0, dur = 0, speed = 1, playing = false;
  var lines = [], lyricKey = null, curLine = -2, lyricEls = [];
  var trackKey = null;

  var PLAY = 'M7.5 4.6v14.8L20 12z', PAUSE = 'M6.5 4.5h3.8v15H6.5zM13.7 4.5h3.8v15h-3.8z';

  function fmt(ms) {
    var s = Math.max(0, Math.floor(ms / 1000));
    var h = Math.floor(s / 3600), m = Math.floor(s / 60) % 60, ss = s % 60;
    return (h ? h + ':' + (m < 10 ? '0' : '') : '') + m + ':' + (ss < 10 ? '0' : '') + ss;
  }
  function nowPos() { return playing ? basePos + (performance.now() - baseAt) * speed : basePos; }

  // ---------------- state ----------------
  PL.music = { render: render };

  // 副屏侧兜底识别“车载蓝牙歌词”（旧版主手机不会处理）：
  // 同一首歌（应用、时长、专辑不变）进度连续，标题却在变，且歌手字段是“歌名-歌手” → 标题其实是歌词
  var lt = { pkg: '', album: '', dur: -1, title: '', pos: 0, car: false };
  function fixCarLyrics(s) {
    if (s.line || !s.title) return; // 新版主手机已处理
    var same = s.pkg === lt.pkg && s.duration > 0 && s.duration === lt.dur && (s.album || '') === lt.album;
    if (!same) lt.car = false;
    else if (s.title !== lt.title && (s.pos || 0) >= lt.pos - 3000 && (s.artist || '').indexOf('-') > 0) lt.car = true;
    lt.pkg = s.pkg; lt.album = s.album || ''; lt.dur = s.duration; lt.title = s.title; lt.pos = s.pos || 0;
    if (lt.car) {
      var a = s.artist, i = a.indexOf('-');
      s.line = s.title;
      s.title = a.slice(0, i).trim();
      s.artist = a.slice(i + 1).trim();
    }
  }

  function render(s) {
    fixCarLyrics(s);
    if (s.none) {
      $('title').textContent = '主手机没有在播放'; $('artist').textContent = '点一个，主手机直接开播';
      trackKey = null; renderPlayers(s.players || []);
      return;
    }
    var key = s.pkg + '|' + s.title + '|' + s.artist;
    var changed = key !== trackKey;
    if (changed && trackKey && !swiping) { remember(snapshot()); forward = []; } // 自然换歌：旧歌记进“上一首”，前进记录作废
    trackKey = key; st = s;

    if (changed) {
      // 标题区：淡出 -> 换字 -> 淡入
      var meta = document.querySelector('.meta');
      meta.classList.add('swap');
      setTimeout(function () {
        $('title').textContent = s.title || s.app || '';
        $('artist').textContent = [s.artist, s.album].filter(Boolean).join(' · ');
        meta.classList.remove('swap', 'loading');
      }, 180);
      // 没有新歌词前先用标题占位（听书、搜不到歌词时也一直显示这个）
      if (lyricKey !== s.title + '|' + (s.artist || '') && lyricKey !== s.title) setLines([], s);
      // 封面：先显示占位，等新图
      if (!s.art) $('cover').classList.remove('loaded');
      landCover();
    }
    if (s.art) setArt(s.art);
    else if (s.hasArt === false) { $('cover-img').classList.remove('show'); $('cover').classList.add('loaded'); PL.bg.setCover(null); }

    dur = s.duration || 0; speed = s.speed || 1; playing = !!s.playing;
    if (playing && s.playing && baseAt) diag('drift', (s.pos || 0) - nowPos()); // 主手机进度 - 副屏推算进度
    basePos = s.pos || 0; baseAt = performance.now();
    $('pp').setAttribute('d', playing ? PAUSE : PLAY);
    document.body.classList.toggle('playing', playing);
    renderSources(s);
    if (changed) { showOffset(); autoOffset = 0; lastLive = ''; liveHist = []; }
    if (s.line) autoSync(s.line);
    if (!lines.length && s.line) liveLine(s.line);
  }

  // 没搜到整首歌词时：把播放器实时发来的每一句攒起来滚动显示（之前只能看到孤零零一行）
  var liveHist = [];
  function liveLine(line) {
    if (liveHist[liveHist.length - 1] === line) return;
    liveHist.push(line);
    if (liveHist.length > 6) liveHist.shift();
    var inner = $('lyrics-inner'); inner.innerHTML = ''; clearGap(inner);
    inner.style.transform = 'translateY(0)';
    liveHist.forEach(function (t, i) {
      var d = document.createElement('div');
      d.className = 'ly ' + (i === liveHist.length - 1 ? 'cur live' : 'past');
      var sp = document.createElement('span'); sp.className = 'lt'; sp.textContent = t;
      d.appendChild(sp); inner.appendChild(d);
    });
    // 当前句放到歌词框中间偏上
    var box = $('lyrics'), last = inner.lastChild;
    var y = box.clientHeight * 0.42 - (last.offsetTop + last.offsetHeight / 2);
    inner.style.transform = 'translateY(' + Math.min(0, y) + 'px)';
  }

  function setArt(b64) {
    var img = $('cover-img'), nimg = new Image(), src = 'data:image/jpeg;base64,' + b64;
    if (img.src === src && img.classList.contains('show')) { nimg.src = src; PL.bg.setCover(nimg); return; }
    nimg.onload = function () {
      img.classList.remove('show');
      setTimeout(function () {
        img.src = nimg.src; img.classList.add('show');
        $('cover').classList.add('loaded');
        PL.bg.setCover(nimg);
      }, img.src ? 160 : 0);
    };
    nimg.src = 'data:image/jpeg;base64,' + b64;
  }

  var srcSig = '', icons = {}; // 包名 -> 图标（base64），主手机每个只发一次

  // 主手机没在播放：列出装了的播放器，点一下让主手机在后台开播（不用掏出手机）
  var playersSig = '', launching = null;
  function renderPlayers(list) {
    list.forEach(function (x) { if (x.icon) icons[x.pkg] = x.icon; });
    var sig = list.map(function (x) { return x.pkg; }).join() + '|' + launching;
    if (sig === playersSig) return; playersSig = sig;
    lines = []; lyricEls = []; curLine = -2; lyricKey = null; // 续播同一首歌时要重新铺歌词
    var inner = $('lyrics-inner'); inner.innerHTML = ''; inner.style.transform = 'translateY(0)'; clearGap(inner);
    var box = document.createElement('div'); box.className = 'players';
    function btn(pkg, label) {
      var b = document.createElement('button'); b.className = 'player' + (launching === pkg ? ' busy' : '');
      if (icons[pkg]) { var im = document.createElement('img'); im.src = 'data:image/png;base64,' + icons[pkg]; b.appendChild(im); }
      var t = document.createElement('span'); t.textContent = launching === pkg ? '正在打开…' : label; b.appendChild(t);
      b.onclick = function () {
        launching = pkg; playersSig = ''; renderPlayers(list);
        PL.send({ t: 'cmd', c: 'launch', p: pkg });
      };
      box.appendChild(b);
    }
    btn('', '继续上次播放');
    list.forEach(function (x) { btn(x.pkg, x.app); });
    inner.appendChild(box);
  }
  PL.on('launchResult', function (m) {
    launching = null; playersSig = '';
    if (!m.ok) $('artist').textContent = (m.app || '播放器') + ' 没能在后台启动，请在主手机上打开一次';
  });
  function renderSources(s) {
    // 同一个 App 可能开了多个播放会话（如番茄），按包名合并，有一个在播就算在播
    var byPkg = {}, ss = [];
    (s.sessions || []).forEach(function (x) {
      if (x.icon) icons[x.pkg] = x.icon;
      if (!byPkg[x.pkg]) { byPkg[x.pkg] = { pkg: x.pkg, app: x.app, state: x.state }; ss.push(byPkg[x.pkg]); }
      else if (x.state === 3) byPkg[x.pkg].state = 3;
    });
    var sig = ss.map(function (x) { return x.pkg + x.state; }).join() + s.pinned + s.pkg;
    if (sig === srcSig) return; srcSig = sig;
    var box = $('sources'); box.innerHTML = '';
    if (ss.length < 2) return;
    function chip(label, on, pkg, playing) {
      var c = document.createElement('div'); c.className = 'chip' + (on ? ' on' : '') + (playing ? ' playing' : '');
      if (icons[pkg]) { var im = document.createElement('img'); im.src = 'data:image/png;base64,' + icons[pkg]; c.appendChild(im); }
      c.appendChild(document.createTextNode(label));
      c.onclick = function () { PL.send({ t: 'cmd', c: 'pin', p: pkg }); };
      box.appendChild(c);
    }
    chip('自动', !s.pinned, '');
    ss.forEach(function (x) { chip(x.app, x.pkg === s.pkg, x.pkg, x.state === 3); });
  }

  // ---------------- 歌词 ----------------
  // lines：逐字歌词；lrc：逐行歌词原文（网易云普通接口只给这个）
  PL.on('lyrics', function (m) {
    lyricKey = m.key; lyricSrc = m.src || '';
    var ls = (m.lines && m.lines.length) ? m.lines : (m.lrc ? L.parseLrc(m.lrc).filter(function (l) { return l.text; }) : []);
    if (m.tlrc && ls.length) L.attachTrans(ls, m.tlrc); // 外文歌：每句下面带中文翻译
    setLines(ls, st);
  });

  function setLines(ls, s) {
    lines = ls; curLine = -2;
    var inner = $('lyrics-inner'); inner.innerHTML = ''; lyricEls = []; clearGap(inner);
    inner.style.transform = 'translateY(0)';
    if (!lines.length) {
      var d = document.createElement('div'); d.className = 'ly empty';
      d.textContent = s ? (s.app && /畅听|喜马拉雅|番茄|书/.test(s.app) ? (s.album || s.title || '') : '暂无歌词') : '';
      inner.appendChild(d);
      // 没有歌词时提示放在歌词框正中间（以前贴在最上面）
      requestAnimationFrame(function () {
        if (lines.length || !d.parentNode) return; // 这一帧之前歌词已经到了：别把真歌词也往下推
        var box = $('lyrics');
        inner.style.transform = 'translateY(' + Math.max(0, box.clientHeight / 2 - d.offsetTop - d.offsetHeight / 2) + 'px)';
      });
      return;
    }
    lines.forEach(function (l) {
      var d = document.createElement('div'); d.className = 'ly' + (l.words ? ' karaoke-able' : '');
      // 文字放进行内 span：一句歌词折成两行时，扫亮按文字顺序走（先第一行再第二行），不会两行同时亮
      var sp = document.createElement('span'); sp.className = 'lt'; sp.textContent = l.text || '♪';
      d.appendChild(sp);
      if (l.tr) { var tr = document.createElement('div'); tr.className = 'tr'; tr.textContent = l.tr; d.appendChild(tr); }
      inner.appendChild(d); lyricEls.push(d);
    });
  }

  // ---------- 歌词时间微调（按歌记住；正值=歌词推后，负值=歌词提前） ----------
  var offsets = {};
  try { offsets = JSON.parse(localStorage.getItem('pl-lyoff') || '{}'); } catch (e) {}
  function songKey() { return st ? (st.title || '') + '|' + (st.artist || '') : ''; }
  var autoOffset = 0; // 由播放器实时歌词自动校准出的偏差（本首有效）
  function curOffset() { return (offsets[songKey()] || 0) + autoOffset; }

  /** 自动校准：播放器（车载蓝牙歌词）刚发来新的一句时，这一句就是“现在”开始唱的；
   *  在整首歌词里找到同一句，算出偏差对齐。之后整首都跟着播放器的节奏走。 */
  var lastLive = '', LIVE_DELAY = 350, lyricSrc = '';
  // ---------- 同步诊断（显示在设置页，不依赖系统日志）----------
  var diagS = { drift: [], sync: [] };
  function diag(k, v) {
    var a = diagS[k]; a.push(Math.round(v)); if (a.length > 20) a.shift();
    var el = document.getElementById('set-diag'); if (!el) return;
    function fmtS(x) {
      if (!x.length) return '暂无';
      var t = x.slice().sort(function (p, q) { return p - q; });
      return '中位 ' + t[t.length >> 1] + 'ms（' + t[0] + '~' + t[t.length - 1] + '，' + x.length + ' 次）';
    }
    el.innerHTML = '进度：' + fmtS(diagS.drift) + '<br>换句：' + fmtS(diagS.sync) + '<br>歌词来源：' + (lyricSrc || '无');
  }
  function norm(t) { return String(t || '').replace(/[\s，。,.!?！？、'"“”‘’()（）-]/g, '').toLowerCase(); }
  /** 两边歌词文字常有细小差异（标点、个别字、多一个语气词）：完全相同，或较长一句包含较短一句，或八成字相同都算同一句 */
  function sameLine(a, b) {
    if (!a || !b) return false;
    if (a === b) return true;
    var s = a.length < b.length ? a : b, l = a.length < b.length ? b : a;
    if (s.length >= 4 && l.indexOf(s) >= 0 && s.length / l.length >= 0.6) return true;
    if (Math.abs(a.length - b.length) > 3 || s.length < 5) return false;
    var hit = 0;
    for (var i = 0; i < s.length; i++) if (l.indexOf(s[i]) >= 0) hit++;
    return hit / l.length >= 0.8;
  }
  function autoSync(line) {
    if (!line || line === lastLive) return;
    lastLive = line; // 先记下：歌词还没到时收到的这句，等歌词到了不能再拿来校准
    if (!lines.length) return;
    var target = norm(line); if (!target) return;
    var pos = nowPos() - (offsets[songKey()] || 0), best = -1, bestDist = Infinity;
    for (var i = 0; i < lines.length; i++) {
      if (!sameLine(norm(lines[i].text), target)) continue;
      var d = Math.abs(lines[i].t - (pos - autoOffset));
      if (d < bestDist) { bestDist = d; best = i; } // 同一句歌词出现多次时取最接近的
    }
    if (best < 0) return;
    // 播放器发出这一句 → 主手机收到 → 蓝牙到副屏，路上约 0.35 秒：收到时这句其实已经唱了一小会儿，要扣掉，
    // 否则歌词会被整体往后推（之前“慢半拍”的原因）。
    var off = pos - LIVE_DELAY - lines[best].t;
    // 酷狗 / QQ 曲库的歌词实测和 QQ 音乐的音频对齐（同一首歌每句开始时间相差 0~150ms），不再去动它，
    // 只校准网易云这类可能是别的版本的歌词。日志记录“播放器换句时刻 - 我们时间轴”的差，用来排查音词不同步。
    var trusted = lyricSrc === 'kugou' || lyricSrc === 'qq';
    var apply = !trusted && Math.abs(off) < 60000 && Math.abs(off - autoOffset) > 1200;
    diag('sync', off);
    if (apply) { autoOffset = off; curLine = -2; }
  }
  function showOffset() {
    var o = curOffset() / 1000, el = document.getElementById('off-val');
    if (el) el.textContent = (o > 0 ? '+' : '') + o.toFixed(1) + 's';
  }
  PL.lyricOffset = function (deltaMs) {
    var k = songKey(); if (!k) return;
    var v = Math.max(-10000, Math.min(10000, curOffset() + deltaMs));
    if (deltaMs === 0) v = 0;
    if (v) offsets[k] = v; else delete offsets[k];
    try { localStorage.setItem('pl-lyoff', JSON.stringify(offsets)); } catch (e) {}
    showOffset(); curLine = -2; // 立即按新偏移重新定位当前行
  };

  function tickLyrics(pos) {
    if (!lines.length) return;
    pos -= curOffset(); // 推后 = 用更早的时间点去找歌词
    var i = L.indexAt(lines, pos);
    updateGap(pos, i); // 先处理间奏三个点（会改变排版），再定位当前行
    if (i !== curLine) {
      // 清掉所有旧高亮（重新校准时间后 curLine 被重置，不能只清上一行）
      var olds = document.querySelectorAll('#lyrics-inner .ly.cur, #lyrics-inner .ly.next');
      for (var oi = 0; oi < olds.length; oi++) olds[oi].classList.remove('cur', 'karaoke', 'next');
      if (lyricEls[curLine]) lyricEls[curLine].classList.add('past');
      curLine = i;
      var el = lyricEls[i];
      if (el) {
        el.classList.remove('past');
        el.classList.add('cur');
        if (lyricEls[i + 1]) lyricEls[i + 1].classList.add('next');
        el.classList.add('karaoke'); // 有逐字时间按字扫亮，没有就按整行时长扫亮
        // 当前行滚到歌词框中间（弹簧缓动由 CSS 负责）
        if (performance.now() > userScrollUntil) centerLine(i, true);
        if (!window.__hasBeat) PL.bg.pulse(0.45); // 没有真实律动时用换行驱动
      } else if (lyricEls[0]) {
        // 还没唱到第一句（前奏 / 刚切歌暂停在 0:00）：把第一句标成“下一句”。
        // 舞台样式只显示当前句和下一句，不标的话整屏是空的
        lyricEls[0].classList.add('next');
        if (performance.now() > userScrollUntil) centerLine(0, true);
      }
    }
    var cur = lyricEls[curLine];
    if (cur && playing) cur.style.setProperty('--p', L.wordProgress(lines[curLine], pos).toFixed(2));
  }
  PL.on('beat', function () { window.__hasBeat = true; });

  // ---------------- 歌词手动滑动（Apple Music 式：拖动翻看，松手 3 秒后回到当前行，点一行跳过去） ----------------
  var lyricOffset = 0, userScrollUntil = 0, recenterTimer = null;
  function setLyricOffset(y, animate) {
    var inner = $('lyrics-inner');
    inner.style.transition = animate ? '' : 'none';
    lyricOffset = y;
    inner.style.transform = 'translateY(' + y + 'px)';
  }
  function centerLine(i, animate) { if (lyricEls[i]) centerEl(lyricEls[i], animate); }
  function centerEl(el, animate) {
    var box = $('lyrics');
    var y = el.offsetTop - (box.clientHeight - el.offsetHeight) / 2;
    // 列表样式：开头几句贴着顶部（Apple Music 式）；舞台样式：任何一句都放在正中间
    var stage = document.body.classList.contains('lyric-stage');
    setLyricOffset(-(stage ? y : Math.max(0, y)), animate);
  }

  // ---------- 间奏三个点（QQ 音乐 / Apple Music 式） ----------
  // 前奏或两句之间空出 5 秒以上：在下一句的位置显示三个点，随时间一个个亮起，第三个亮满时下一句正好开唱；
  // 这期间上一句恢复成普通颜色，视线落在三个点上。逐行歌词只知道开始时间，所以只在前奏时出现。
  var dotsEl = null, dotsAt = -2;
  function clearGap(inner) { inner.classList.remove('gap'); dotsAt = -2; }
  function lineEnd(l) {
    var w = l.words;
    return w && w.length ? w[w.length - 1].t + w[w.length - 1].d : l.t + l.d;
  }
  function updateGap(pos, i) {
    var inner = $('lyrics-inner'), next = lines[i + 1];
    var start = i < 0 ? 0 : lineEnd(lines[i]);
    var on = !!next && next.t - start >= 5000 && pos >= start + 300 && pos < next.t;
    if (!dotsEl) { dotsEl = document.createElement('div'); dotsEl.className = 'ly-dots'; dotsEl.innerHTML = '<i></i><i></i><i></i>'; }
    inner.classList.toggle('gap', on);
    if (!on) {
      if (dotsEl.parentNode) dotsEl.parentNode.removeChild(dotsEl);
      dotsAt = -2;
      return;
    }
    if (dotsAt !== i + 1 || dotsEl.parentNode !== inner) {
      inner.insertBefore(dotsEl, lyricEls[i + 1] || null);
      dotsAt = i + 1;
      if (performance.now() > userScrollUntil) centerEl(dotsEl, true);
    }
    var p = (pos - start) / (next.t - start), d = dotsEl.children;
    for (var k = 0; k < 3; k++) d[k].style.opacity = (0.22 + 0.78 * Math.max(0, Math.min(1, p * 3 - k))).toFixed(2);
    // 轻轻呼吸；快到下一句时收一下，提示马上开唱
    var breathe = 1 + 0.07 * Math.sin(performance.now() / 380), tail = p > 0.92 ? 1 - (p - 0.92) * 2.5 : 1;
    dotsEl.style.transform = 'scale(' + (breathe * tail).toFixed(3) + ')';
  }
  PL.lyricsDrag = {
    start: function () { clearTimeout(recenterTimer); userScrollUntil = Infinity; this.base = lyricOffset; },
    move: function (dy) {
      var inner = $('lyrics-inner'), box = $('lyrics');
      var min = -(inner.scrollHeight - box.clientHeight / 2), max = box.clientHeight / 2;
      setLyricOffset(Math.max(min, Math.min(max, this.base + dy)), false);
    },
    end: function () {
      userScrollUntil = performance.now() + 3000;
      recenterTimer = setTimeout(function () { centerLine(curLine, true); }, 3000);
    },
    tap: function (target) {
      var i = lyricEls.indexOf(target.closest ? target.closest('.ly') : null);
      if (i < 0 || !lines[i]) return;
      basePos = lines[i].t; baseAt = performance.now();
      PL.send({ t: 'cmd', c: 'seekTo', v: lines[i].t });
      userScrollUntil = 0; centerLine(i, true);
    }
  };

  // ---------------- 进度循环 ----------------
  // 省电：不再每帧改动页面。歌词扫亮 15 次/秒，进度条和时间只在数值变化时更新
  var lastBar = '', lastPos = '', lastDur = '', lastLoop = 0;
  function loop(now) {
    setTimeout(function () { requestAnimationFrame(loop); }, document.hidden ? 1000 : playing ? 66 : 500);
    if (document.hidden) return;
    lastLoop = now;
    var pos = Math.min(nowPos(), dur || Infinity);
    if (dur > 0) {
      var w = (pos / dur * 100).toFixed(1) + '%';
      if (w !== lastBar) { $('bar-fill').style.width = w; lastBar = w; }
      var fp = fmt(pos), fd = '-' + fmt(dur - pos);
      if (fp !== lastPos) { $('t-pos').textContent = fp; lastPos = fp; }
      if (fd !== lastDur) { $('t-dur').textContent = fd; lastDur = fd; }
    }
    tickLyrics(pos);
  }

  // ---------------- 按钮 ----------------
  function bindButtons() {
    document.querySelectorAll('.controls button').forEach(function (b) {
      b.addEventListener('click', function () {
        var c = b.dataset.cmd, v = b.dataset.v ? parseInt(b.dataset.v, 10) : 0;
        if (c === 'toggle') { playing = !playing; basePos = nowPos(); baseAt = performance.now(); $('pp').setAttribute('d', playing ? PAUSE : PLAY); }
        if (c === 'next' || c === 'prev') return commit(c);
        PL.send({ t: 'cmd', c: c, v: v });
      });
    });
    // 点进度条跳转
    $('bar').parentNode.addEventListener('click', function (e) {
      if (!dur) return;
      var r = $('bar').getBoundingClientRect(), f = (e.clientX - r.left) / r.width;
      if (f < 0 || f > 1) return;
      basePos = dur * f; baseAt = performance.now();
      PL.send({ t: 'cmd', c: 'seekTo', v: Math.round(dur * f) });
    });
  }

  // ---------------- 切歌转场 ----------------
  /** 封面飞出（300ms），从另一侧带着占位飞入，等新歌状态到达后换图 */
  // ---------------- 切歌：一首歌一页，整页跟手左右滑 ----------------
  // 上一首：刚显示过，封面 / 歌名 / 歌词都留着一份，拖出来就是真的上一首，松手直接到位；
  // 下一首：播放器公开了播放队列就显示真的下一首；QQ 音乐不公开，就显示骨架页，新歌到了淡入。
  var history = [], forward = [], swiping = false, ghostDir = null;
  function landCover() {}
  function snapshot() {
    var img = $('cover-img');
    return { key: trackKey, title: $('title').textContent, artist: $('artist').textContent,
      art: img.classList.contains('show') ? img.src : '', lines: lines, lyricKey: lyricKey };
  }
  function remember(snap) {
    if (!snap.key || (history.length && history[history.length - 1].key === snap.key)) return;
    history.push(snap);
    if (history.length > 12) history.shift();
  }
  function queueNext() {
    var q = (st && st.queue) || [];
    for (var i = 0; i < q.length - 1; i++) if (q[i].active) return { title: q[i + 1].title, artist: q[i + 1].sub || '', art: '', lines: null };
    return null;
  }
  function neighbor(dir) {
    if (dir === 'prev') return history[history.length - 1] || null;
    return forward[forward.length - 1] || queueNext();
  }
  function esc(t) { return String(t || '').replace(/[&<>"]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; }); }
  function fillGhost(info) {
    var art = info && info.art ? '<img class="show" src="' + info.art + '">' : '';
    var ls = info && info.lines ? info.lines.slice(0, 6).map(function (l, i) {
      return '<div class="ly' + (i === 0 ? ' cur' : '') + '"><span class="lt">' + esc(l.text) + '</span>' + (l.tr ? '<div class="tr">' + esc(l.tr) + '</div>' : '') + '</div>';
    }).join('') : '';
    $('track-ghost').innerHTML = '<div class="now"><div class="cover-wrap"><div class="cover' + (art ? ' loaded' : '') + '">' + art +
      '<div class="cover-ph"></div></div></div><div class="meta' + (info ? '' : ' loading') + '"><div class="title">' + (info ? esc(info.title) : '') +
      '</div><div class="artist">' + (info ? esc(info.artist) : '') + '</div></div></div><div class="lyrics"><div class="ghost-lines">' + ls + '</div></div>';
  }
  /** 当前页移到 x，旁边的页紧贴着它（下一首在右边，上一首在左边） */
  function setX(x, dir, anim) {
    var t = $('track'), g = $('track-ghost'), W = $('track-vp').clientWidth;
    t.classList.toggle('sliding', !!anim); g.classList.toggle('sliding', !!anim);
    t.style.transform = x ? 'translateX(' + x + 'px)' : '';
    g.style.transform = 'translateX(' + ((dir === 'next' ? W : -W) + x) + 'px)';
    g.classList.add('on');
  }
  function dragTrack(dx) {
    if (swiping) return;
    var dir = dx < 0 ? 'next' : 'prev';
    if (dir !== ghostDir) { ghostDir = dir; fillGhost(neighbor(dir)); }
    setX(dx, dir, false);
  }
  function cancelDrag() {
    if (!ghostDir || swiping) return;
    setX(0, ghostDir, true);
    setTimeout(function () { if (!swiping) { $('track-ghost').classList.remove('on'); ghostDir = null; } }, 400);
  }
  /** 把一首歌的内容直接放到当前页（info 为空 = 骨架页，等主手机发来新歌） */
  function applyInfo(info) {
    var meta = document.querySelector('.meta'), img = $('cover-img');
    meta.classList.remove('swap');
    meta.classList.toggle('loading', !info);
    $('title').textContent = info ? info.title : '';
    $('artist').textContent = info ? info.artist : '';
    if (info && info.art) { img.src = info.art; img.classList.add('show'); $('cover').classList.add('loaded'); }
    else { img.classList.remove('show'); $('cover').classList.remove('loaded'); }
    if (info && info.key) {
      trackKey = info.key;                // 主手机发来的新状态和它一致，就不会再闪一次
      setLines(info.lines || [], st); lyricKey = info.lyricKey;
    } else { trackKey = null; setLines([], null); }
  }
  function commit(dir) {
    if (swiping) return;
    swiping = true;
    var info = neighbor(dir), cur = snapshot(), W = $('track-vp').clientWidth;
    if (ghostDir !== dir) { ghostDir = dir; fillGhost(info); setX(0, dir, false); void $('track').offsetWidth; }
    PL.send({ t: 'cmd', c: dir });       // 先发命令，主手机在动画期间就开始换歌
    setX(dir === 'next' ? -W : W, dir, true);
    setTimeout(function () {
      if (dir === 'prev') { if (history.length) history.pop(); if (cur.key) forward.push(cur); }
      else { if (forward.length && info === forward[forward.length - 1]) forward.pop(); remember(cur); }
      if (trackKey === cur.key) applyInfo(info); // 新歌在动画期间已经到了、画好了，就别再用预载内容覆盖
      // 无动画地回到原位：此时当前页的内容已经是旁边那页的内容，看不出跳变
      $('track').classList.remove('sliding'); $('track').style.transform = '';
      $('track-ghost').classList.remove('on', 'sliding'); ghostDir = null;
      swiping = false;
      // 兜底：2.5 秒还没收到新歌（比如已经是最后一首），恢复原来那首
      var k = trackKey;
      setTimeout(function () { if (trackKey === k && k === null && st && cur.key) applyInfo(cur); }, 2500);
    }, 390);
  }

  // ---------------- 全局手势 ----------------
  var page = 0;
  PL.setPage = function (p) {
    page = p;
    var pages = $('pages'); pages.classList.remove('dragging');
    pages.style.transform = 'translateY(' + (-p * 100) + '%)';
    document.querySelectorAll('#dots i').forEach(function (d, i) { d.classList.toggle('on', i === p); });
    PL.emit('_page', p);
  };
  PL.getPage = function () { return page; };

  function bindGestures() {
    var sx, sy, st0, axis, lastX, lastY, lastT, vx, vy, active = false, onCover = false, onLyrics = false;
    var pages = $('pages'), cover = $('cover');
    document.addEventListener('pointerdown', function (e) {
      if (e.target.closest('button, .chip, .nav-pill, .clock, .progress, .volume, .sheet, .offline.show')) return;
      active = true; axis = null; sx = lastX = e.clientX; sy = lastY = e.clientY; st0 = lastT = performance.now(); vx = vy = 0;
      onCover = page === 0 && !!e.target.closest('.now, .lyrics');
      onLyrics = page === 0 && !!e.target.closest('.lyrics') && lyricEls.length > 0;
    });
    document.addEventListener('pointermove', function (e) {
      if (!active) return;
      var dx = e.clientX - sx, dy = e.clientY - sy, now = performance.now(), dt = Math.max(1, now - lastT);
      vx = (e.clientX - lastX) / dt; vy = (e.clientY - lastY) / dt; lastX = e.clientX; lastY = e.clientY; lastT = now;
      if (!axis) axis = PL.gesture.lockAxis(dx, dy);
      if (axis === 'x' && onCover) {
        dragTrack(dx);
      } else if (axis === 'y' && onLyrics) {
        if (!PL.lyricsDrag.dragging) { PL.lyricsDrag.dragging = true; PL.lyricsDrag.start(); }
        PL.lyricsDrag.move(dy);
      } else if (axis === 'y') {
        pages.classList.add('dragging');
        // 翻到头时加阻尼
        var off = -page * innerHeight + dy;
        if (off > 0 || off < -innerHeight) off = -page * innerHeight + dy * 0.3;
        pages.style.transform = 'translateY(' + off + 'px)';
      }
    });
    function end(e) {
      if (!active) return; active = false;
      var dx = e.clientX - sx, dy = e.clientY - sy;
      var r = PL.gesture.classify(dx, dy, vx, vy, innerWidth, innerHeight);
      if (onLyrics && PL.lyricsDrag.dragging) { PL.lyricsDrag.dragging = false; PL.lyricsDrag.end(); return; }
      if (onLyrics && !axis && Math.abs(dx) < 10 && Math.abs(dy) < 10) { PL.lyricsDrag.tap(e.target); return; }
      if (axis === 'x' && onCover) {
        if (r === 'next' || r === 'prev') commit(r);
        else cancelDrag(); // 没拖够：弹回
      } else if (axis === 'y') {
        if (r === 'pageDown' && page === 0) PL.setPage(1);
        else if (r === 'pageUp' && page === 1) PL.setPage(0);
        else PL.setPage(page);
      }
    }
    document.addEventListener('pointerup', end);
    document.addEventListener('pointercancel', end);
  }

  PL.on('state', render);
  document.addEventListener('DOMContentLoaded', function () {
    document.getElementById('off-minus').addEventListener('click', function () { PL.lyricOffset(-500); });
    document.getElementById('off-plus').addEventListener('click', function () { PL.lyricOffset(500); });
    document.getElementById('off-val').addEventListener('click', function () { PL.lyricOffset(0); });
    function bd(d) { document.getElementById('bd-val').textContent = PL.beatDelay(d) + 'ms'; }
    document.getElementById('bd-val').textContent = PL.getBeatDelay() + 'ms';
    document.getElementById('bd-minus').addEventListener('click', function () { bd(-50); });
    document.getElementById('bd-plus').addEventListener('click', function () { bd(50); });
    document.getElementById('bd-val').addEventListener('click', function () { bd(0); });
  });
  document.addEventListener('DOMContentLoaded', function () { bindButtons(); bindGestures(); requestAnimationFrame(loop); });
})();
