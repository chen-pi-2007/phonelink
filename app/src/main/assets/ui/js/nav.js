/* 导航页 + 插播提示条（停在音乐页时从顶部滑下，灵动岛式展开）。 */
(function () {
  var PL = typeof window !== 'undefined' ? window.PL : null;
  var $ = function (id) { return document.getElementById(id); };
  var active = false, pillTimer = null, lastDist = null, endTimer = null;

  // 高德 ICON 编号 / turn 字段 -> 箭头旋转角度
  var ROT = { 2: -90, 3: 90, 4: -45, 5: 45, 6: -135, 7: 135, 8: 180, 9: 0, left: -90, right: 90, uturn: 180, straight: 0 };

  function arrowAngle(n) {
    if (n.turn in ROT) return ROT[n.turn];
    if (n.iconId in ROT) return ROT[n.iconId];
    var t = (n.title || '') + ' ' + (n.text || '');
    if (/掉头|调头/.test(t)) return 180;
    if (/左后/.test(t)) return -135;
    if (/右后/.test(t)) return 135;
    if (/左前|靠左/.test(t) && !/左转/.test(t)) return /直行/.test(t) ? 0 : -45;
    if (/右前|靠右/.test(t) && !/右转/.test(t)) return /直行/.test(t) ? 0 : 45;
    if (/左转|向左/.test(t)) return -90;
    if (/右转|向右/.test(t)) return 90;
    if (/直行/.test(t)) return 0;
    if (/左/.test(t)) return -90;
    if (/右/.test(t)) return 90;
    return 0;
  }

  /** 从 "300米 左转"、"前方280米后左转" 这类标题里拆出距离和动作 */
  function split(n) {
    var title = (n && n.title) || '';
    var m = title.match(/^\s*(?:前方|约|行驶|骑行|步行|还有)?\s*([\d.]+\s*(?:米|公里|千米|km|m))(?:后)?\s*(.*)$/i);
    return m ? { dist: m[1].replace(/\s+/g, ''), act: m[2].replace(/^后(?=[左右直掉调靠进驶])/, '') } : { dist: title, act: '' };
  }

  var EMPTY_IDLE = '主手机未在导航<br><small>开启高德/百度导航并锁屏或退至后台后自动同步 · 下滑返回音乐</small>';

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = { arrowAngle: arrowAngle, split: split };
    return;
  }

  function render(n) {
    clearTimeout(endTimer);
    if (!n || n.end) {
      if (!active) return;
      active = false;
      $('nav-live').classList.add('hidden');
      $('nav-empty').classList.remove('hidden');
      $('nav-empty').innerHTML = '导航已结束<br><small>下滑回到音乐</small>';
      hidePill();
      // 停在导航页的话，2 秒后自动回到音乐页
      endTimer = setTimeout(function () {
        if (PL.getPage() === 1 && !active) PL.setPage(0);
        $('nav-empty').innerHTML = EMPTY_IDLE;
      }, 2000);
      return;
    }
    var first = !active; active = true;
    var p = split(n);
    $('nav-empty').classList.add('hidden');
    var live = $('nav-live');
    if (first) { live.classList.remove('hidden'); live.style.animation = 'none'; void live.offsetWidth; live.style.animation = ''; }
    $('nav-dist').textContent = p.dist;
    $('nav-road').textContent = (p.act ? p.act + ' · ' : '') + (n.text || n.big || '');
    $('nav-sub').textContent = [n.sub, n.app].filter(Boolean).join(' · ');
    var hasIcon = !!n.icon;
    $('nav-icon').classList.toggle('hidden', !hasIcon);
    $('nav-arrow').classList.toggle('hidden', hasIcon);
    if (hasIcon) $('nav-icon').src = 'data:image/png;base64,' + n.icon;
    else $('nav-arrow').style.transform = 'rotate(' + arrowAngle(n) + 'deg)';

    // 插播：刚开始导航，或动作/路名变化（新路口）时弹出 6 秒
    var sig = p.act + (n.text || '');
    if (PL.getPage() === 0 && (first || sig !== lastDist)) showPill(n, p);
    else if ($('nav-pill').classList.contains('show')) fillPill(n, p);
    lastDist = sig;
  }

  function fillPill(n, p) {
    $('pill-dist').textContent = p.dist + (p.act ? ' ' + p.act : '');
    $('pill-road').textContent = n.text || '';
    var img = $('pill-icon');
    if (n.icon) { img.src = 'data:image/png;base64,' + n.icon; img.classList.remove('hidden'); }
    else img.classList.add('hidden');
  }
  function showPill(n, p) {
    fillPill(n, p);
    $('nav-pill').classList.add('show');
    clearTimeout(pillTimer);
    pillTimer = setTimeout(hidePill, 6000);
  }
  function hidePill() { clearTimeout(pillTimer); $('nav-pill').classList.remove('show'); }

  PL.nav = { render: render };
  PL.on('nav', render);
  PL.on('conn', function (m) { if (!m.up) render(null); });
  PL.on('_page', function (p) { if (p === 1) hidePill(); });
  document.addEventListener('DOMContentLoaded', function () {
    $('nav-pill').addEventListener('click', function () { hidePill(); PL.setPage(1); });
  });
})();
