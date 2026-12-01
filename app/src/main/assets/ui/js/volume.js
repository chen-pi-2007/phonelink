/* 主手机音量：状态里带 vol/volMax（新版主手机才有），副屏发 {t:'cmd', c:'vol', d:±1} 或 {v:格数}。 */
(function () {
  var PL = window.PL;
  var $ = function (id) { return document.getElementById(id); };
  var vol = -1, max = 15, holdUntil = 0, sendTimer = null, pendingV = null;

  function show(v, m) {
    if (m > 0) max = m;
    vol = Math.max(0, Math.min(max, v));
    $('volume').classList.remove('hidden');
    $('vol-fill').style.width = (vol / max * 100).toFixed(1) + '%';
    $('vol-num').textContent = vol;
  }
  function fromHost(m) {
    if (m.vol === undefined) return;
    if (performance.now() < holdUntil) return; // 刚手动调过：先信本地，避免旧状态把条拉回去
    show(m.vol, m.volMax);
  }
  PL.on('state', fromHost);
  PL.on('vol', function (m) { holdUntil = 0; show(m.vol, m.volMax); });

  function step(d) {
    if (vol < 0) return;
    holdUntil = performance.now() + 1500;
    // 和主手机同样的算法预先显示：落在整档上（9 → 10 → 20，69 → 60），不会先跳一下再弹回
    var st = Math.max(1, Math.round(max / 15));
    show(d > 0 ? (Math.floor(vol / st) + 1) * st : (Math.ceil(vol / st) - 1) * st, max);
    PL.send({ t: 'cmd', c: 'vol', d: d });
  }
  /** 拖动时最多每 150ms 发一次绝对值 */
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

  // 副屏实体音量键（原生转过来）：调主手机音量，屏幕中间弹出音量提示 1.5 秒
  var hud = null, hudTimer = null;
  function showHud() {
    if (!hud) {
      hud = document.createElement('div'); hud.className = 'vol-hud';
      hud.innerHTML = '<svg viewBox="0 0 24 24"><path d="M4 9h4l5-4v14l-5-4H4z"/></svg><div class="vol-hud-bar"><i></i></div><b></b>';
      document.body.appendChild(hud);
    }
    var known = vol >= 0;
    hud.querySelector('i').style.width = known ? (vol / max * 100).toFixed(1) + '%' : '0';
    hud.querySelector('b').textContent = known ? vol : '主手机需更新';
    hud.classList.add('show');
    clearTimeout(hudTimer);
    hudTimer = setTimeout(function () { hud.classList.remove('show'); }, 1500);
  }
  PL.volKey = function (d) {
    if (vol >= 0) step(d);
    showHud();
  };
  PL.on('vol', function () { if (hud && hud.classList.contains('show')) showHud(); });

  document.addEventListener('DOMContentLoaded', function () {
    $('vol-down').addEventListener('click', function () { step(-1); });
    $('vol-up').addEventListener('click', function () { step(1); });
    var bar = $('vol-bar'), dragging = false;
    function at(e) {
      var r = bar.getBoundingClientRect();
      setAbs(Math.round(Math.max(0, Math.min(1, (e.clientX - r.left) / r.width)) * max));
    }
    bar.addEventListener('pointerdown', function (e) { if (vol < 0) return; dragging = true; try { bar.setPointerCapture(e.pointerId); } catch (x) {} at(e); });
    bar.addEventListener('pointermove', function (e) { if (dragging) at(e); });
    bar.addEventListener('pointerup', function () { dragging = false; });
    bar.addEventListener('pointercancel', function () { dragging = false; });
  });
})();
