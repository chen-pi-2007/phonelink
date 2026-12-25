/* 音乐页：封面卡片、歌词滚动、进度、控制按钮、来源切换；以及全局手势（左右切歌、上下翻页）。 */
(function () {
  var PL = window.PL, L = PL.lyrics;
  var $ = function (id) { return document.getElementById(id); };

  var st = null;                 // 最近一次 state
  var clock = new PL.PlaybackClock(), dur = 0, playing = false;
  var lines = [], curLine = -2, lyricEls = [];
  var trackKey = null, metaTimer, artRequest = 0, trackDuration = 0;
  var hostArt = '', pendingArt = '';

  var PLAY = 'M7.5 4.6v14.8L20 12z', PAUSE = 'M6.5 4.5h3.8v15H6.5zM13.7 4.5h3.8v15h-3.8z';

  function fmt(ms) {
    var s = Math.max(0, Math.floor(ms / 1000));
    var h = Math.floor(s / 3600), m = Math.floor(s / 60) % 60, ss = s % 60;
    return (h ? h + ':' + (m < 10 ? '0' : '') : '') + m + ':' + (ss < 10 ? '0' : '') + ss;
  }
  function trackTitle(s) { return (s && (s.title || s.app)) || ''; }
  function trackArtist(s) { return s ? [s.artist, s.album].filter(Boolean).join(' · ') : ''; }
  function nowPos() { return Math.max(0, Math.min(clock.read(performance.now()), dur || Infinity)); }
  function setPlaying(on) {
    var changed = playing !== on;
    playing = on;
    $('pp').setAttribute('d', playing ? PAUSE : PLAY);
    document.body.classList.toggle('playing', playing);
    if (changed) PL.emit('_playing', playing);
  }

  function seek(pos) {
    var to = Math.max(0, Math.min(Math.round(pos), dur || Infinity));
    clock.set(to, performance.now(), clock.rate);
    lastLive = '';
    PL.send({ t: 'cmd', c: 'seekTo', v: to });
    refresh();
  }

  // ---------------- state ----------------
  PL.music = { render: render };

  // 副屏侧兜底识别“车载蓝牙歌词”（旧版主手机不会处理）：
  // 同一首歌（应用、时长、专辑不变）进度连续，标题却在变，且歌手字段是“歌名-歌手” → 标题其实是歌词
  var lt = { pkg: '', album: '', dur: -1, title: '', pos: 0, car: false };
  function fixCarLyrics(s) {
    if (s.posAt != null || s.line || !s.title) return; // 新版主手机已处理
    var same = s.pkg === lt.pkg && s.duration > 0 && s.duration === lt.dur && (s.album || '') === lt.album;
    if (!same || (s.artist || '').indexOf('-') < 1) lt.car = false;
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
    var oldArt = hostArt;
    hostArt = PL.resolveCover(hostArt, s);
    document.body.classList.toggle('no-player', !!s.none);
    $('cover-wrap').disabled = !!s.none;
    $('lyr-btn').disabled = !!s.none;
    document.querySelectorAll('.controls button').forEach(function (b) { b.disabled = !!s.none; });
    if (s.none) {
      cancelSeek();
      clearTimeout(metaTimer);
      document.querySelector('.meta').classList.remove('swap', 'loading');
      if (st || oldArt || !$('cover').classList.contains('loaded')) clearArt();
      history = []; forward = [];
      st = null; dur = 0; clock.set(0, performance.now(), 0); setPlaying(false);
      resetSync(); showDiag(); renderSources(s);
      $('title').textContent = '主手机没有在播放'; $('artist').textContent = '点一个，主手机直接开播';
      trackKey = null; renderPlayers(s.players || []);
      refresh();
      return;
    }
    playersSig = '';
    var key = s.pkg + '|' + s.title + '|' + s.artist;
    var otherVersion = st && s.title === st.title && s.artist === st.artist &&
      s.duration > 0 && trackDuration > 0 && Math.abs(s.duration - trackDuration) >= 1000;
    var changed = key !== trackKey || otherVersion;
    // 预览上一首时页面可能已经就位，播放时钟仍要按主机确认的新歌重置。
    var newTrack = !st || st.pkg !== s.pkg || st.title !== s.title || st.artist !== s.artist || otherVersion;
    if (newTrack || !trackDuration) trackDuration = Math.max(0, s.duration || 0);
    if (changed && trackKey && !swiping) { remember(snapshot(oldArt)); forward = []; } // 自然换歌：旧歌记进“上一首”，前进记录作废
    trackKey = key; st = s;
    if (newTrack) { resetSync(); PL.emit('_track'); }

    var meta = document.querySelector('.meta');
    var nextTitle = trackTitle(s), nextArtist = trackArtist(s);
    if (changed) {
      // 标题区：淡出 -> 换字 -> 淡入
      meta.classList.add('swap');
      clearTimeout(metaTimer);
      metaTimer = setTimeout(function () {
        $('title').textContent = nextTitle;
        $('artist').textContent = nextArtist;
        meta.classList.remove('swap', 'loading');
      }, 180);
      // 换来源时，两个播放器可能正好有同名歌曲。不能按歌名沿用上一份时间轴。
      lyricSrc = ''; setLines([], s);
    } else if (!meta.classList.contains('swap')) {
      meta.classList.remove('loading');
      if ($('title').textContent !== nextTitle) $('title').textContent = nextTitle;
      if ($('artist').textContent !== nextArtist) $('artist').textContent = nextArtist;
    }
    if (hostArt) {
      if (changed || newTrack || oldArt !== hostArt || !$('cover-img').classList.contains('show')) setArt(hostArt);
    } else if (changed || oldArt || pendingArt || $('cover-img').classList.contains('show')) {
      clearArt();
    }

    applyOutputRoute(s);
    dur = Math.max(0, s.duration || 0);
    var age = 0;
    if (s.localAt != null && window.PLNative && window.PLNative.elapsedMs) {
      age = Math.max(0, window.PLNative.elapsedMs() - s.localAt);
    }
    var drift = clock.sync(s, performance.now(), age, newTrack, !newTrack && !isSingingWord());
    setPlaying(!!s.playing);
    if (drift !== null) diag('drift', drift);
    else lastLive = '';
    renderSources(s);
    if (s.line && playing && s.pos >= 0) autoSync(s.line, s.pos);
    if (!lines.length && s.line) liveLine(s.line);
    showDiag(); refresh();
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
    recenter(false);
  }

  function clearArt() {
    artRequest++; pendingArt = '';
    $('cover-img').classList.remove('show'); $('cover-img').removeAttribute('src');
    $('cover').classList.add('loaded');
    PL.bg.setCover(null);
  }

  function setArt(b64) {
    if (pendingArt === b64) return;
    var request = ++artRequest, img = $('cover-img'), src = 'data:image/jpeg;base64,' + b64;
    pendingArt = '';
    if (img.src === src) {
      img.classList.add('show'); $('cover').classList.add('loaded');
      return;
    }
    pendingArt = b64;
    var nimg = new Image();
    if (!img.classList.contains('show')) $('cover').classList.remove('loaded');
    nimg.onerror = function () { if (request === artRequest) clearArt(); };
    nimg.onload = function () {
      if (request !== artRequest) return;
      img.classList.remove('show');
      setTimeout(function () {
        if (request !== artRequest) return;
        pendingArt = '';
        img.src = nimg.src; img.classList.add('show');
        $('cover').classList.add('loaded');
        PL.bg.setCover(nimg);
      }, img.src ? 160 : 0);
    };
    nimg.src = src;
  }

  var srcSig = '', icons = {}; // 包名 -> 图标（base64），主手机每个只发一次

  // 主手机没在播放：列出装了的播放器，点一下让主手机在后台开播（不用掏出手机）
  var playersSig = '', launching = null;
  function renderPlayers(list) {
    list.forEach(function (x) { if (x.icon) icons[x.pkg] = x.icon; });
    var sig = list.map(function (x) { return x.pkg; }).join() + '|' + launching;
    if (sig === playersSig) return; playersSig = sig;
    lines = []; lyricEls = []; curLine = -2; activeWords = null; lyricSrc = '';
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
      var c = document.createElement('button'); c.className = 'chip' + (on ? ' on' : '') + (playing ? ' playing' : '');
      c.setAttribute('aria-pressed', String(on));
      if (icons[pkg]) { var im = document.createElement('img'); im.src = 'data:image/png;base64,' + icons[pkg]; c.appendChild(im); }
      c.appendChild(document.createTextNode(label));
      c.onclick = function () { PL.send({ t: 'cmd', c: 'pin', p: pkg }); };
      box.appendChild(c);
    }
    chip('自动', !s.pinned, '');
    ss.forEach(function (x) { chip(x.app, x.pkg === s.pinned, x.pkg, x.state === 3); });
  }

  // ---------------- 歌词 ----------------
  // lines：逐字歌词；lrc：逐行歌词原文（网易云普通接口只给这个）
  PL.on('lyrics', function (m) {
    // WebView 重载时原生会补发缓存，连切或离开播放器时也可能收到上一首。
    if (!st || (m.key && m.key !== songKey() && m.key !== st.title)) return;
    if (m.pkg && m.pkg !== st.pkg) return;
    if (m.duration > 0 && trackDuration > 0 && Math.abs(m.duration - trackDuration) >= 1000) return;
    lyricSrc = m.src || '';
    var ls = Array.isArray(m.lines) && m.lines.length ? m.lines.filter(function (l) {
      return l && typeof l.text === 'string' && Number.isFinite(l.t);
    }).sort(function (a, b) { return a.t - b.t; }) : (m.lrc ? L.parseLrc(m.lrc).filter(function (l) { return l.text; }) : []);
    if (m.tlrc && ls.length) L.attachTrans(ls, m.tlrc); // 外文歌：每句下面带中文翻译
    if (ls.length || !liveHist.length) setLines(ls, st);
    showDiag(); refresh();
  });

  function setLines(ls, s) {
    playersSig = '';
    lines = ls; curLine = -2; activeWords = null;
    clearTimeout(recenterTimer); userScrollUntil = 0; lyricOffset = 0;
    var inner = $('lyrics-inner'); inner.innerHTML = ''; lyricEls = []; clearGap(inner);
    setLyricOffset(0, false);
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
      var d = document.createElement('div'); d.className = 'ly';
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
  function curOffset() { return offsets[songKey()] || autoOffset; }
  // 本机所有歌曲的声学输出延迟，支持按主手机当前出声通道（蓝牙耳机/有线/扬声器）独立记忆并自动切换。
  var outputOffset = 0, defaultOutputOffset = 0, outputMap = {}, outKey = 'default', outName = '';
  try {
    defaultOutputOffset = +localStorage.getItem('pl-output-offset') || 0;
    outputMap = JSON.parse(localStorage.getItem('pl-output-map') || '{}') || {};
    outputOffset = defaultOutputOffset;
  } catch (e) { outputMap = {}; }
  function applyOutputRoute(s) {
    var nextKey = (s && s.outKey) ? String(s.outKey) : 'default';
    var nextName = (s && s.outName) ? String(s.outName) : '';
    if (nextKey === outKey && nextName === outName) return;
    outKey = nextKey; outName = nextName;
    if (outKey === 'default') outputOffset = defaultOutputOffset;
    else if (Object.prototype.hasOwnProperty.call(outputMap, outKey)) outputOffset = +outputMap[outKey] || 0;
    else outputOffset = 0;
    showOffset();
  }
  function adjustOutput(delta) {
    outputOffset = delta === 0 ? 0 : Math.max(-1000, Math.min(1000, outputOffset + delta));
    try {
      if (outKey === 'default') {
        defaultOutputOffset = outputOffset;
        localStorage.setItem('pl-output-offset', String(outputOffset));
      } else {
        if (outputOffset) outputMap[outKey] = outputOffset; else delete outputMap[outKey];
        localStorage.setItem('pl-output-map', JSON.stringify(outputMap));
      }
    } catch (e) {}
    showOffset(); refresh();
  }
  var lastLive = '', lyricSrc = '', manual = false;
  function resetSync() {
    autoOffset = 0; lastLive = ''; liveHist = []; manual = !!offsets[songKey()];
    diagS = { drift: [], sync: [] };
    showOffset();
  }
  // ---------- 同步诊断（显示在设置页，不依赖系统日志）----------
  var diagS = { drift: [], sync: [] };
  function diag(k, v) {
    var a = diagS[k]; a.push(Math.round(v)); if (a.length > 20) a.shift();
  }
  function showDiag() {
    var el = document.getElementById('set-diag'); if (!el) return;
    if (!st) { el.textContent = '等待播放'; return; }
    function fmtS(x) {
      if (!x.length) return '等待采样';
      var t = x.slice().sort(function (p, q) { return p - q; });
      var mid = Math.floor(t.length / 2);
      var median = t.length % 2 ? t[mid] : Math.round((t[mid - 1] + t[mid]) / 2);
      return '中位 ' + median + ' ms（' + x.length + ' 次）';
    }
    var source = { kugou: '酷狗', qq: 'QQ 音乐', netease: '网易云', demo: '演示数据' }[lyricSrc];
    var mode = lines.length ? (lines.some(L.timedWords) ? '有逐字时间' : '仅逐行') :
      (liveHist.length ? '播放器实时单句' : '暂无歌词');
    var link = st.clockRtt >= 0 ? '蓝牙往返 ' + st.clockRtt + ' ms' : '蓝牙尚未对时';
    el.textContent = (source ? source + ' · ' : '') + mode + ' · ' + link +
      (outName ? ' · ' + outName : '') +
      '\n进度差 ' + fmtS(diagS.drift) + '\n换句差 ' + fmtS(diagS.sync) +
      (autoOffset ? '\n自动调整 ' + autoOffset + ' ms' : '');
  }
  function autoSync(line, pos) {
    if (!line || line === lastLive) return;
    var previous = lastLive;
    lastLive = line;
    // 刚连上、跳转或恢复播放时可能已唱到半句，只比较后续真正换句的消息。
    if (!previous || !lines.length) return;
    var target = L.normLine(line); if (!target) return;
    var best = -1, bestDist = Infinity;
    for (var i = 0; i < lines.length; i++) {
      if (!L.sameLine(L.normLine(lines[i].text), target)) continue;
      var d = Math.abs(lines[i].t - (pos - autoOffset));
      if (d < bestDist) { bestDist = d; best = i; } // 同一句歌词出现多次时取最接近的
    }
    if (best < 0) return;
    // pos 与 line 来自同一条主机消息，直接比较，不能再扣一次假定的蓝牙延迟。
    // 该值包含播放器更新元数据的滞后，不代表耳机出声时间。
    diag('sync', pos - lines[best].t);
    if (lyricSrc !== 'netease' || manual) return;
    var off = L.stableOffset(diagS.sync);
    if (off !== null && Math.abs(off - autoOffset) > 1200) {
      autoOffset = off; showOffset();
    }
  }
  function showOffset() {
    var o = curOffset() / 1000, el = document.getElementById('off-val');
    if (el) el.textContent = (o > 0 ? '+' : '') + o.toFixed(1) + 's';
    $('output-val').textContent = (outputOffset > 0 ? '+' : '') + outputOffset + 'ms';
    var lbl = document.getElementById('output-label');
    if (lbl) lbl.textContent = outName ? '全部歌曲 · ' + outName : '全部歌曲';
  }
  PL.lyricOffset = function (deltaMs) {
    var k = songKey(); if (!k) return;
    var v = Math.max(-10000, Math.min(10000, curOffset() + deltaMs));
    if (deltaMs === 0) v = 0;
    manual = true; autoOffset = 0;
    if (v) offsets[k] = v; else delete offsets[k];
    try { localStorage.setItem('pl-lyoff', JSON.stringify(offsets)); } catch (e) {}
    showOffset(); showDiag(); refresh();
  };

  // 仅当前句拆成逐词的行内元素。词尾空格放到渐变跨度外，避免后段时长在不可见空白上空扫。
  var activeWords = null;
  function isSingingWord() {
    if (!lines.length || curLine < 0 || dotsAt >= 0 || !activeWords) return false;
    for (var k = 0; k < activeWords.length; k++) {
      if (activeWords[k].fill > 0 && activeWords[k].fill < 1000) return true;
    }
    return false;
  }
  function prepareWords(i) {
    var line = lines[i], words = L.timedWords(line);
    if (!words) return;
    var text = lyricEls[i].firstChild, frag = document.createDocumentFragment();
    activeWords = words.map(function (word) {
      var raw = word.w, trimmed = raw.replace(/\s+$/, ''), tail = raw.slice(trimmed.length);
      var span = document.createElement('span');
      span.textContent = trimmed || raw;
      frag.appendChild(span);
      if (trimmed && tail) frag.appendChild(document.createTextNode(tail));
      return { el: span, word: word, fill: -1 };
    });
    text.textContent = ''; text.appendChild(frag);
  }
  function paintWords(pos) {
    if (!activeWords) return;
    for (var k = 0; k < activeWords.length; k++) {
      var w = activeWords[k], fill = Math.round(L.wordProgress(w.word, pos) * 1000);
      if (fill === w.fill) continue;
      var cls = fill === 1000 ? 'sung' : fill === 0 ? 'waiting' : 'singing';
      if (w.el.className !== cls) w.el.className = cls;
      if (cls === 'singing') w.el.style.setProperty('--fill', (fill / 10) + '%');
      w.fill = fill;
    }
  }
  function tickLyrics(pos) {
    if (!lines.length) return;
    pos -= curOffset() + outputOffset;
    var i = L.indexAt(lines, pos);
    updateGap(pos, i); // 先处理间奏三个点（会改变排版），再定位当前行
    if (i !== curLine) {
      var animate = curLine !== -2 && Math.abs(curLine - i) === 1;
      if (lyricEls[curLine + 1]) lyricEls[curLine + 1].classList.remove('next');
      if (lyricEls[curLine]) {
        var old = lyricEls[curLine];
        old.classList.remove('cur'); old.classList.add('past');
        if (activeWords) old.firstChild.textContent = lines[curLine].text;
      }
      activeWords = null;
      curLine = i;
      var el = lyricEls[i];
      if (el) {
        el.classList.remove('past');
        el.classList.add('cur');
        if (lyricEls[i + 1]) lyricEls[i + 1].classList.add('next');
        prepareWords(i);
      } else if (lyricEls[0]) {
        // 还没唱到第一句（前奏 / 刚切歌暂停在 0:00）：把第一句标成“下一句”。
        // 舞台样式只显示当前句和下一句，不标的话整屏是空的
        lyricEls[0].classList.add('next');
      }
      recenter(animate);
    }
    paintWords(pos);
  }

  // ---------------- 歌词手动滑动（Apple Music 式：拖动翻看，松手 3 秒后回到当前行，点一行跳过去） ----------------
  var lyricOffset = 0, userScrollUntil = 0, recenterTimer = null;
  function setLyricOffset(y, animate) {
    var inner = $('lyrics-inner');
    inner.style.transition = animate ? '' : 'none';
    lyricOffset = y;
    inner.style.transform = 'translateY(' + y + 'px)';
  }
  function recenter(animate) {
    if (performance.now() < userScrollUntil) return;
    var el = dotsAt >= 0 ? dotsEl : lyricEls[Math.max(0, curLine)];
    if (!el) el = $('lyrics-inner').querySelector('.ly.empty, .ly.live');
    if (el) centerEl(el, animate);
  }
  function centerEl(el, animate) {
    var box = $('lyrics');
    var y = el.offsetTop - (box.clientHeight - el.offsetHeight) / 2;
    // 列表样式：开头几句贴着顶部（Apple Music 式）；舞台样式：任何一句都放在正中间
    var stage = document.body.classList.contains('lyric-stage') || el.classList.contains('empty');
    setLyricOffset(-(stage ? y : Math.max(0, y)), animate);
  }

  // 间奏三个点（QQ 音乐 / Apple Music 式）
  var dotsEl = null, dotsAt = -2, gapOn = false;
  function clearGap(inner) { if (gapOn) { inner.classList.remove('gap'); gapOn = false; } dotsAt = -2; }
  function lineEnd(l) {
    var w = l.words;
    return w && w.length && w[w.length - 1] ? w[w.length - 1].t + w[w.length - 1].d : l.t + l.d;
  }
  function updateGap(pos, i) {
    var inner = elInner || (elInner = $('lyrics-inner')), next = lines[i + 1];
    var start = i < 0 ? 0 : lineEnd(lines[i]);
    var on = !!next && next.t - start >= 5000 && pos >= start + 300 && pos < next.t;
    if (on !== gapOn) { inner.classList.toggle('gap', on); gapOn = on; }
    if (!on) {
      if (dotsEl && dotsEl.parentNode) {
        dotsEl.parentNode.removeChild(dotsEl);
        dotsAt = -2;
        if (curLine === i) recenter(true);
      } else {
        dotsAt = -2;
      }
      return;
    }
    if (!dotsEl) { dotsEl = document.createElement('div'); dotsEl.className = 'ly-dots'; dotsEl.innerHTML = '<i></i><i></i><i></i>'; }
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
      recenterTimer = setTimeout(function () { userScrollUntil = 0; recenter(true); }, 3000);
    },
    tap: function (target) {
      var i = lyricEls.indexOf(target.closest ? target.closest('.ly') : null);
      if (i < 0 || !lines[i]) return;
      userScrollUntil = 0; seek(lines[i].t + curOffset() + outputOffset); recenter(true);
    }
  };

  // ---------------- 进度循环 ----------------
  // 热路径缓存 DOM 引用，并在词间停顿/行尾等待时自动按下一事件时刻休眠，消除空转 rAF。
  var elBarFill = null, elTPos = null, elTDur = null, elInner = null;
  var lastBar = '', lastPos = '', lastDur = '', loopTimer = 0;
  var seeking = false, seekId = null, seekRatio = 0, skipNextBarClick = false, lastPointerSeek = 0;
  function paintProgress(pos) {
    var bf = elBarFill || (elBarFill = $('bar-fill'));
    var tp = elTPos || (elTPos = $('t-pos'));
    var td = elTDur || (elTDur = $('t-dur'));
    var w = dur ? (pos / dur * 100).toFixed(1) + '%' : '0%';
    if (w !== lastBar) { bf.style.width = w; lastBar = w; }
    var fp = fmt(pos), fd = dur ? '-' + fmt(dur - pos) : '0:00';
    if (fp !== lastPos) { tp.textContent = fp; lastPos = fp; }
    if (fd !== lastDur) { td.textContent = fd; lastDur = fd; }
  }
  function cancelSeek() {
    if (!seeking) return;
    seeking = false; seekId = null;
    $('bar').parentNode.classList.remove('seeking');
  }
  function nextFrameDelay(pos, showWords) {
    var rate = Math.max(0.5, clock.rate || 1);
    var toSec = (1000 - (Math.floor(pos) % 1000)) / rate;
    if (!showWords) return Math.max(120, Math.min(250, Math.floor(toSec)));
    if (dotsAt >= 0) return 45;
    var eff = pos - curOffset() - outputOffset;
    var nextEvent = Infinity;
    if (activeWords) {
      for (var k = 0; k < activeWords.length; k++) {
        var wd = activeWords[k].word;
        if (eff >= wd.t - 60 && eff < wd.t + wd.d) return 32; // 正在扫亮某字：保持 30fps
        if (wd.t > eff && wd.t - eff < nextEvent) nextEvent = wd.t - eff;
      }
    }
    if (lines.length) {
      var nxt = lines[curLine + 1];
      if (nxt && nxt.t > eff && nxt.t - eff < nextEvent) nextEvent = nxt.t - eff;
    } else {
      return Math.max(100, Math.min(250, Math.floor(toSec)));
    }
    var toWord = nextEvent < Infinity ? (nextEvent - 20) / rate : 250;
    return Math.max(32, Math.min(240, Math.floor(Math.min(toSec, toWord))));
  }
  function refresh() {
    if (document.hidden) return;
    var pos = nowPos();
    if (!seeking) paintProgress(pos);
    var showWords = !document.body.classList.contains('cover-mode');
    if (showWords) tickLyrics(pos);
    if (playing && !loopTimer && (!dur || pos < dur)) {
      loopTimer = setTimeout(function () {
        requestAnimationFrame(function () { loopTimer = 0; refresh(); });
      }, nextFrameDelay(pos, showWords));
    }
  }

  // ---------------- 按钮 ----------------
  function bindButtons() {
    document.querySelectorAll('.controls button').forEach(function (b) {
      b.addEventListener('click', function () {
        if (!st) return;
        var c = b.dataset.cmd, v = b.dataset.v ? parseInt(b.dataset.v, 10) : 0;
        if (c === 'toggle') {
          clock.set(nowPos(), performance.now(), playing ? 0 : ((st && st.speed) || 1));
          setPlaying(!playing); lastLive = ''; refresh();
        }
        if (c === 'next' || c === 'prev') return commit(c);
        PL.send({ t: 'cmd', c: c, v: v });
      });
    });
    // 点按或横向拖动进度条跳转（拖动中实时预览目标时间，松手只发一次 seekTo）
    var prog = $('bar').parentNode;
    function barRatio(clientX) {
      var r = $('bar').getBoundingClientRect();
      return r.width ? (clientX - r.left) / r.width : -1;
    }
    function inBarHit(clientX, clientY) {
      var r = $('bar').getBoundingClientRect();
      if (!r.width || Math.abs(clientY - r.top - r.height / 2) > 24) return false;
      var f = (clientX - r.left) / r.width;
      return f >= 0 && f <= 1;
    }
    prog.addEventListener('pointerdown', function (e) {
      skipNextBarClick = false;
      if (!dur || (e.button && e.button !== 0) || !inBarHit(e.clientX, e.clientY)) return;
      seeking = true;
      seekId = e.pointerId;
      seekRatio = Math.max(0, Math.min(1, barRatio(e.clientX)));
      prog.classList.add('seeking');
      if (prog.setPointerCapture) { try { prog.setPointerCapture(e.pointerId); } catch (err) {} }
      paintProgress(dur * seekRatio);
    });
    prog.addEventListener('pointermove', function (e) {
      if (!seeking || e.pointerId !== seekId) return;
      if (!dur) { cancelSeek(); refresh(); return; }
      seekRatio = Math.max(0, Math.min(1, barRatio(e.clientX)));
      paintProgress(dur * seekRatio);
    });
    prog.addEventListener('pointerup', function (e) {
      if (!seeking || e.pointerId !== seekId) return;
      var hadDur = dur;
      cancelSeek();
      if (!hadDur) { refresh(); return; }
      seekRatio = Math.max(0, Math.min(1, barRatio(e.clientX)));
      skipNextBarClick = true;
      lastPointerSeek = performance.now();
      seek(hadDur * seekRatio);
    });
    prog.addEventListener('pointercancel', function (e) {
      if (e.pointerId === seekId) { cancelSeek(); refresh(); }
    });
    prog.addEventListener('lostpointercapture', function () {
      if (seeking) { cancelSeek(); refresh(); }
    });
    prog.addEventListener('click', function (e) {
      if (skipNextBarClick && performance.now() - lastPointerSeek < 450) {
        skipNextBarClick = false;
        return;
      }
      skipNextBarClick = false;
      if (!dur || !inBarHit(e.clientX, e.clientY)) return;
      seek(dur * barRatio(e.clientX));
    });
  }

  // ---------------- 切歌转场 ----------------
  // ---------------- 切歌：一首歌一页，整页跟手左右滑 ----------------
  // 上一首：刚显示过，封面 / 歌名 / 歌词都留着一份，拖出来就是真的上一首，松手直接到位；
  // 下一首：播放器公开了播放队列就显示真的下一首；QQ 音乐不公开，就显示骨架页，新歌到了淡入。
  var history = [], forward = [], swiping = false, ghostDir = null;
  function snapshot(artOverride) {
    var img = $('cover-img'), b64 = artOverride !== undefined ? artOverride : hostArt;
    var artSrc = b64 ? 'data:image/jpeg;base64,' + b64 : (img.classList.contains('show') ? img.src : '');
    return { key: trackKey, title: st ? trackTitle(st) : $('title').textContent,
      artist: st ? trackArtist(st) : $('artist').textContent, art: artSrc, lines: lines, src: lyricSrc };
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
    if (!st || swiping) return;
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
    clearTimeout(metaTimer);
    artRequest++; pendingArt = '';
    var meta = document.querySelector('.meta'), img = $('cover-img');
    meta.classList.remove('swap');
    meta.classList.toggle('loading', !info);
    $('title').textContent = info ? info.title : '';
    $('artist').textContent = info ? info.artist : '';
    if (info && info.art) { img.src = info.art; img.classList.add('show'); $('cover').classList.add('loaded'); }
    else { img.classList.remove('show'); $('cover').classList.remove('loaded'); }
    if (info && info.key) {
      trackKey = info.key;                // 主手机发来的新状态和它一致，就不会再闪一次
      setLines(info.lines || [], st); lyricSrc = info.src || '';
    } else { trackKey = null; lyricSrc = ''; setLines([], null); }
  }
  function commit(dir) {
    if (!st || swiping) return;
    swiping = true;
    var info = neighbor(dir), cur = snapshot(), W = $('track-vp').clientWidth;
    if (ghostDir !== dir) { ghostDir = dir; fillGhost(info); setX(0, dir, false); void $('track').offsetWidth; }
    PL.send({ t: 'cmd', c: dir });       // 先发命令，主手机在动画期间就开始换歌
    setX(dir === 'next' ? -W : W, dir, true);
    setTimeout(function () {
      if (st) {
        if (dir === 'prev') { if (history.length) history.pop(); if (cur.key) forward.push(cur); }
        else { if (forward.length && info === forward[forward.length - 1]) forward.pop(); remember(cur); }
        if (trackKey === cur.key) applyInfo(info); // 新歌在动画期间已经到了、画好了，就别再用预载内容覆盖
      }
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
    document.body.classList.toggle('show-nav', p === 1);
  };
  PL.getPage = function () { return page; };

  function bindGestures() {
    var sx, sy, st0, axis, lastX, lastY, lastT, vx, vy, active = false, onCover = false, onLyrics = false;
    var pages = $('pages'), cover = $('cover-wrap'), tapArt = false;
    // 横向划过封面仍切歌，只有轻触才放大。键盘触发的 click 没有 pointer 序列。
    cover.addEventListener('click', function (e) { if (e.detail === 0 && !swiping) PL.toggleCover(); });
    document.addEventListener('pointerdown', function (e) {
      tapArt = cover.contains(e.target) && !cover.disabled;
      if (!tapArt && e.target.closest('button, .chip, .nav-pill, .clock, .progress, .sheet, .offline.show')) return;
      active = true; axis = null; sx = lastX = e.clientX; sy = lastY = e.clientY; st0 = lastT = performance.now(); vx = vy = 0;
      onCover = page === 0 && !!e.target.closest('.now, .lyrics');
      // 舞台模式和大封面模式下歌词区不滚动长列表，上下划直接切到导航页
      onLyrics = page === 0 && !document.body.classList.contains('lyric-stage') &&
        !document.body.classList.contains('cover-mode') && !!e.target.closest('.lyrics') && lyricEls.length > 1;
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
      if (tapArt && !axis && Math.abs(dx) < 10 && Math.abs(dy) < 10 && !swiping && !cover.disabled) {
        PL.toggleCover(); return;
      }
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
    document.addEventListener('pointercancel', function () {
      if (!active) return;
      active = false;
      if (PL.lyricsDrag.dragging) { PL.lyricsDrag.dragging = false; PL.lyricsDrag.end(); }
      if (axis === 'x') cancelDrag();
      if (pages.classList.contains('dragging')) PL.setPage(page);
    });
  }

  PL.on('state', render);
  PL.on('conn', function (m) {
    if (m.up) return;
    cancelSeek();
    hostArt = ''; pendingArt = ''; artRequest++;
    history = []; forward = [];
    if (!playing) return;
    clock.set(nowPos(), performance.now(), 0);
    setPlaying(false); lastLive = '';
  });
  document.addEventListener('DOMContentLoaded', function () {
    showOffset();
    $('output-minus').addEventListener('click', function () { adjustOutput(-50); });
    $('output-plus').addEventListener('click', function () { adjustOutput(50); });
    $('output-val').addEventListener('click', function () { adjustOutput(0); });
    document.getElementById('off-minus').addEventListener('click', function () { PL.lyricOffset(-100); });
    document.getElementById('off-plus').addEventListener('click', function () { PL.lyricOffset(100); });
    document.getElementById('off-val').addEventListener('click', function () { PL.lyricOffset(0); });
    function bd(d) { document.getElementById('bd-val').textContent = PL.beatDelay(d) + 'ms'; }
    document.getElementById('bd-val').textContent = PL.getBeatDelay() + 'ms';
    document.getElementById('bd-minus').addEventListener('click', function () { bd(-50); });
    document.getElementById('bd-plus').addEventListener('click', function () { bd(50); });
    document.getElementById('bd-val').addEventListener('click', function () { bd(0); });
  });
  document.addEventListener('DOMContentLoaded', function () {
    bindButtons(); bindGestures();
    $('dots').addEventListener('click', function () { PL.setPage(page === 0 ? 1 : 0); });
    var layout = function () { recenter(false); };
    PL.on('_lyricMode', function (mode) {
      if (mode === 'cover') return;
      userScrollUntil = 0; refresh(); layout();
    });
    PL.on('_theme', layout);
    if (window.ResizeObserver) new ResizeObserver(layout).observe($('lyrics'));
    else window.addEventListener('resize', layout);
    document.addEventListener('visibilitychange', refresh);
  });
})();
