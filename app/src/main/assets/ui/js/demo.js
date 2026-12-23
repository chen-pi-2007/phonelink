/* 演示模式：没有原生桥（在电脑浏览器里打开）时，用假数据驱动界面，用来出样稿和调手感。 */
(function () {
  var PL = window.PL;
  if (PL.hasNative) return;

  function makeArt(c1, c2, c3) {
    var cv = document.createElement('canvas'); cv.width = cv.height = 320;
    var g = cv.getContext('2d');
    var lg = g.createLinearGradient(0, 0, 0, 245);
    lg.addColorStop(0, c1); lg.addColorStop(.52, c2); lg.addColorStop(1, c3);
    g.fillStyle = lg; g.fillRect(0, 0, 320, 320);
    g.fillStyle = '#fff0d9'; g.beginPath(); g.arc(208, 126, 58, 0, Math.PI * 2); g.fill();
    for (var i = 0; i < 4; i++) {
      g.fillStyle = ['#535089', '#35396b', '#162948', '#0a152c'][i];
      g.beginPath(); g.moveTo(0, 320);
      for (var x = 0; x <= 320; x += 4) {
        var y = 155 + 32 * i + Math.sin(x / 57 + i * 1.8) * 32 + Math.sin(x / 22 + i) * 9 + Math.sin(x * .46) * 2;
        g.lineTo(x, y);
      }
      g.lineTo(320, 320); g.fill();
    }
    g.fillStyle = '#d2ffff'; g.beginPath(); g.moveTo(220, 218);
    g.bezierCurveTo(160, 245, 270, 249, 48, 320); g.lineTo(145, 320);
    g.bezierCurveTo(268, 245, 171, 247, 220, 218); g.fill();
    return cv.toDataURL('image/jpeg', .8).split(',')[1];
  }

  // 仅供电脑演示。第一句含短音、停顿和拖音，方便观察是否误用整句匀速扫亮。
  function words(lines) {
    return lines.map(function (l, index) {
      var chars = Array.from(l.text), per = l.d * 0.85 / Math.max(1, chars.length);
      var start = [0, 230, 1120, 1500, 1870, 2150], duration = [230, 430, 380, 370, 280, 1350];
      var uneven = index === 0 && chars.length === 6;
      return { t: l.t, d: l.d, text: l.text, words: chars.map(function (ch, i) {
        return { t: l.t + (uneven ? start[i] : i * per), d: uneven ? duration[i] : per, w: ch };
      }) };
    });
  }

  var songs = [
    { title: '夜骑', artist: '演示乐队', album: '城市边缘', dur: 200000, art: makeArt('#122553', '#ad88d2', '#ffb794'),
      lrc: '[00:00.50]风从耳边掠过\n[00:04.20]路灯一盏一盏后退\n[00:08.00]手机在车把上发着光\n[00:11.60]歌词替我记住这条街\n[00:15.40]下一个路口 向左转\n[00:19.20]把今晚骑成一首歌\n[00:23.00]（间奏）\n[00:30.00]风从耳边掠过\n[00:33.80]我们不说再见' },
    { title: '晴天以后', artist: '某某某', album: '示例专辑', dur: 185000, art: makeArt('#f7971e', '#ffd200', '#21d4fd'),
      lrc: '[00:00.80]天空刚被洗过\n[00:04.60]影子拉得很长\n[00:08.40]你说慢一点也没关系\n[00:12.20]反正终点就在前方' },
    { title: '第十二章 雨夜来客', artist: '有声书 · 演示', album: '番茄畅听', dur: 1500000, art: makeArt('#232526', '#414345', '#6b8f71'), lrc: '' }
  ];

  var idx = 0, pos = 0, playing = true, last = Date.now(), artSentFor = -1;
  var pinned = '', songIndex = 0, positions = [0, 0, 0];
  var nextAlarm = (function () { var d = new Date(); d.setDate(d.getDate() + 1); d.setHours(7, 30, 0, 0); return d.getTime(); })();

  function state() {
    var s = songs[idx];
    var m = { t: 'state', pkg: idx === 2 ? 'x' : 'demo', app: idx === 2 ? '番茄畅听' : 'QQ音乐', title: s.title, artist: s.artist, album: s.album,
      duration: s.dur, pos: pos, playing: playing, speed: 1, vol: demoVol, volMax: 15, hasArt: true, nextAlarm: nextAlarm, pinned: pinned,
      sessions: [{ pkg: 'demo', app: 'QQ音乐', state: playing && idx !== 2 ? 3 : 2 },
        { pkg: 'x', app: '番茄畅听', state: playing && idx === 2 ? 3 : 2 }] };
    if (artSentFor !== idx) { m.art = s.art; artSentFor = idx; }
    return m;
  }

  function sendLyrics() {
    var s = songs[idx];
    PL.onMessage({ t: 'lyrics', key: s.title + '|' + s.artist, src: 'demo', lines: s.lrc ? words(PL.lyrics.parseLrc(s.lrc)) : [] });
  }

  function change(d) {
    var count = pinned === 'demo' ? 2 : songs.length;
    if (pinned !== 'x') idx = (idx + d + count) % count;
    pos = 0; playing = true;
    // 模拟网络延迟：状态先到，封面和歌词稍后到
    setTimeout(function () { PL.onMessage(state()); sendLyrics(); }, 450);
  }

  var demoVol = 8;
  PL.on('_demoCmd', function (c) {
    if (c.c === 'vol') { demoVol = Math.max(0, Math.min(15, c.v !== undefined ? c.v : demoVol + c.d)); setTimeout(function () { PL.onMessage({ t: 'vol', vol: demoVol, volMax: 15 }); }, 120); return; }
    if (c.c === 'toggle') playing = !playing;
    else if (c.c === 'pin') {
      pinned = c.p;
      if (idx !== 2) songIndex = idx;
      positions[idx] = pos;
      if (pinned) idx = pinned === 'x' ? 2 : songIndex;
      pos = positions[idx];
      PL.onMessage(state()); sendLyrics(); return;
    }
    else if (c.c === 'next') return change(1);
    else if (c.c === 'prev') return change(-1);
    else if (c.c === 'seekBy') pos = Math.max(0, pos + c.v);
    else if (c.c === 'seekTo') pos = c.v;
    PL.onMessage(state());
  });

  PL.demo = { start: function () {
    PL.onMessage({ t: 'conn', up: false, text: '演示模式：正在连接…' });
    setTimeout(function () {
      PL.onMessage({ t: 'conn', up: true, name: '演示主手机' });
      PL.onMessage(state()); sendLyrics();
    }, 900);
    // 进度与状态
    setInterval(function () {
      var now = Date.now(); if (playing) pos += now - last; last = now;
      if (pos > songs[idx].dur) change(1);
    }, 100);
    setInterval(function () { PL.onMessage(state()); }, 5000);
    // 假频谱：120BPM 底鼓（每拍开头低音冲高后衰减），带强弱，和主手机一样约 20 次/秒
    var t0 = Date.now();
    setInterval(function () {
      if (!playing) return;
      var ms = Date.now() - t0, ph = ms % 500, n = Math.floor(ms / 500);
      var kick = Math.exp(-ph / 90) * (n % 4 === 0 ? 1 : 0.7);
      var mid = .09 + .08 * Math.cos(ms / 180), hat = .23 * Math.exp(-((ms + 250) % 500) / 80);
      var b = [.02 + kick * .5, .025 + kick * .62, .04 + kick * .3,
        mid, .08 + .06 * Math.sin(ms / 130), mid * .6 + hat * .36, hat * .8, hat];
      PL.onMessage({ t: 'beat', e: kick, onset: ph < 50, b: b.map(function (v) { return Math.round(v * 1000) / 1000; }) });
    }, 50);
    // 导航：15 秒后开始，40 秒结束
    var dist = 620;
    setTimeout(function () {
      var timer = setInterval(function () {
        dist -= 18;
        if (dist < 0) dist = 480;
        PL.onMessage({ t: 'nav', src: 'demo', app: '高德地图', title: dist + '米 左转', text: '进入 建设南路', sub: '剩余 5.2公里 · 14分钟', iconId: 2, dist: dist, turn: 'left' });
      }, 1000);
      setTimeout(function () { clearInterval(timer); PL.onMessage({ t: 'nav', end: true }); }, 25000);
    }, 15000);
  } };

  document.addEventListener('DOMContentLoaded', function () { PL.demo.start(); });
})();
