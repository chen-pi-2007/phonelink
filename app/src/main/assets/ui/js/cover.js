/* 上一首预览只改变页面显示。蓝牙增量消息始终基于主机最近一次发来的图片。 */
(function () {
  function resolveCover(previous, state) {
    if (state.none || state.hasArt === false) return '';
    if (state.art) return state.art;
    return state.hasArt ? previous || '' : '';
  }
  if (typeof module !== 'undefined' && module.exports) module.exports = resolveCover;
  else window.PL.resolveCover = resolveCover;
})();
