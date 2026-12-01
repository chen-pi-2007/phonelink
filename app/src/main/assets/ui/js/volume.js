/* 主手机音量：状态里带 vol/volMax（新版主手机才有），副屏发 {t:'cmd', c:'vol', d:±1} 或 {v:绝对值}。
 * 界面：Apple Music 式细条（按住变粗、拖动或点按定位）；按副屏实体音量键时右侧滑出竖向胶囊。 */
(function () {
  var PL = window.PL;
  var $ = function (id) { return document.getElementById(id); };
  var vol = -1, max = 15, holdUntil = 0, sendTimer = null, pendingV = null;
  var SPK = 'M3.5 9.2h3.2L11 5.6v12.8l-4.3-3.6H3.5z';

  function pct() { return max > 0 ? vol / max * 100 : 0; }
  function show(v, m) {
    if (m > 0) max = m;
    vol = Math.max(0, Math.min(max, v));
    $('volume').classList.remove('hidden');
    $('vol-fill').style.width = pct().toFixed(1) + '%';
    $('volume').setAttribute('aria-valuenow', Math.round(pct()));
    if (hud) paintHud();
  }
  function fromHost(m) {
    if (m.vol === undefined) return;
    if (performance.now() < holdUntil) return; // 刚手动调过：先信本地，避免旧状态把条拉回去
    show(m.vol, m.volMax);
  }
  PL.on('state', fromHost);
  PL.on('vol', function (m) { holdUntil = 0; show(m.vol, m.volMax); });

  /** 加减一档：和主手机同样的算法，落在整档上（9 → 10 → 20，69 → 60），不会先跳一下再弹回 */
  function step(d) {
    if (vol < 0) return;
    holdUntil = performance.now() + 1500;
    var st = Math.max(1, Math.round(max / 15));
    show(d > 0 ? (Math.floor(vol / st) + 1) * st : (Math.ceil(vol / st) - 1) * st, max);
    PL.send({ t: 'cmd', c: 'vol', d: d });
  }
  /** 拖动：最多每 150ms 发一次绝对值 */
  function setAbs(v) {
    holdUntil = performance.now() + 1500;
    show(v, max);
    pendingV = vol;
    if (sendTimer) return;
    sendTimer = setTimeout(function () {
      sendTimer = null;
      PL.send({ t: 'cmd', c: 'vol', v: pendingV });
    }, 150);
  }

  // ---------- 实体音量键：右侧竖向胶囊 ----------
  var hud = null, hudTimer = null;
  function paintHud() {
    hud.querySelector('i').style.height = (vol >= 0 ? pct() : 0).toFixed(1) + '%';
    hud.querySelector('.w').style.opacity = vol > 0 ? 1 : 0; // 静音时只剩喇叭
  }
  function showHud() {
    if (!hud) {
      hud = document.createElement('div'); hud.className = 'vol-hud';
      hud.innerHTML = '<i></i><svg viewBox="0 0 24 24"><path d="' + SPK + '"/><path class="w" d="M14.5 9.5a3.5 3.5 0 0 1 0 5M17 7a7 7 0 0 1 0 10"/></svg>';
      document.body.appendChild(hud);
    }
    paintHud();
    hud.classList.add('show');
    clearTimeout(hudTimer);
    hudTimer = setTimeout(function () { hud.classList.remove('show'); }, 1600);
  }
  PL.volKey = function (d) {
    if (vol >= 0) step(d);
    showHud();
  };

  // ---------- 音量条：按住变粗，拖动/点按定位 ----------
  document.addEventListener('DOMContentLoaded', function () {
    var box = $('volume'), bar = $('vol-bar'), dragging = false, relax = null;
    function at(e) {
      var r = bar.getBoundingClientRect();
      setAbs(Math.round(Math.max(0, Math.min(1, (e.clientX - r.left) / r.width)) * max));
    }
    function down(e) {
      if (vol < 0) return;
      dragging = true; clearTimeout(relax); box.classList.add('active');
      try { bar.setPointerCapture(e.pointerId); } catch (x) {}
      at(e);
    }
    function up() {
      if (!dragging) return;
      dragging = false;
      relax = setTimeout(function () { box.classList.remove('active'); }, 450); // 松手后稍停再变细，能看清调到哪
    }
    bar.addEventListener('pointerdown', down);
    bar.addEventListener('pointermove', function (e) { if (dragging) at(e); });
    bar.addEventListener('pointerup', up);
    bar.addEventListener('pointercancel', up);
  });
})();
