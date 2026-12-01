/* 歌单面板：播放队列（播放器公开了才有）+ 播放器的歌单（通过车机接口一层层浏览），点一首直接在主手机上播。 */
(function () {
  var PL = window.PL;
  var $ = function (id) { return document.getElementById(id); };
  var st = null, stack = [], cache = {}, isOpen = false;

  PL.on('state', function (s) { if (!s.none) st = s; });
  PL.on('browse', function (m) {
    cache[m.id] = m;
    var cur = stack.length ? stack[stack.length - 1].id : '';
    if (isOpen && m.id === cur) render();
  });

  function esc(t) { return String(t || '').replace(/[&<>"]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; }); }
  function row(cls, title, sub, data) {
    var d = document.createElement('div');
    d.className = 'lib-item ' + cls;
    d.innerHTML = '<div class="lib-t">' + esc(title) + '</div>' + (sub ? '<div class="lib-s">' + esc(sub) + '</div>' : '');
    for (var k in data) d.dataset[k] = data[k];
    return d;
  }
  function note(text) { var d = document.createElement('div'); d.className = 'lib-note'; d.textContent = text; return d; }
  function head(text) { var d = document.createElement('div'); d.className = 'lib-h'; d.textContent = text; return d; }

  function render() {
    var list = $('lib-list'), top = stack[stack.length - 1];
    list.innerHTML = '';
    $('lib-title').textContent = top ? top.title : '歌单';
    $('lib-back').classList.toggle('hidden', !top);
    if (!top) {
      var q = (st && st.queue) || [];
      if (q.length) {
        list.appendChild(head('播放队列'));
        q.forEach(function (x) { list.appendChild(row(x.active ? 'on' : '', x.title, x.sub, { q: x.id })); });
      }
      list.appendChild(head((st && st.app ? st.app : '播放器') + ' 的歌单'));
    }
    var m = cache[top ? top.id : ''];
    if (!m) { list.appendChild(note('正在读取…')); return; }
    if (m.err) { list.appendChild(note(m.err)); return; }
    if (!m.items.length) { list.appendChild(note('这里是空的')); return; }
    m.items.forEach(function (x) {
      list.appendChild(row(x.folder ? 'folder' : '', x.title, x.sub, x.folder ? { f: x.id, n: x.title } : { p: x.id }));
    });
  }
  function load(id) {
    if (!cache[id]) PL.send({ t: 'cmd', c: 'browse', id: id });
    render();
  }
  function open() {
    isOpen = true; stack = []; cache = {}; // 每次打开都重新读，歌单可能变了
    $('lib').classList.add('show');
    load('');
  }
  function close() { isOpen = false; $('lib').classList.remove('show'); }

  document.addEventListener('DOMContentLoaded', function () {
    $('lib-btn').addEventListener('click', open);
    $('lib-close').addEventListener('click', close);
    $('lib').addEventListener('click', function (e) { if (e.target.id === 'lib') close(); });
    $('lib-back').addEventListener('click', function () { stack.pop(); render(); });
    $('lib-list').addEventListener('click', function (e) {
      var it = e.target.closest('.lib-item');
      if (!it) return;
      if (it.dataset.f !== undefined) { stack.push({ id: it.dataset.f, title: it.dataset.n }); load(it.dataset.f); }
      else if (it.dataset.p !== undefined) { PL.send({ t: 'cmd', c: 'playId', id: it.dataset.p }); close(); }
      else if (it.dataset.q !== undefined) { PL.send({ t: 'cmd', c: 'queue', v: +it.dataset.q }); close(); }
    });
  });
  PL.closeLibrary = function () { if (!isOpen) return false; if (stack.length) { stack.pop(); render(); } else close(); return true; };
})();
