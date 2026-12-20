(function () {
  var w = window.innerWidth, h = window.innerHeight;
  var pts = [
    [Math.round(w / 2), Math.round(h / 2)],
    [Math.round(w / 2), Math.round(h * 0.3)],
    [Math.round(w / 2), Math.round(h * 0.75)]
  ];
  return JSON.stringify(pts.map(function (p) {
    var els = document.elementsFromPoint(p[0], p[1]).slice(0, 3).map(function (e) {
      return e.tagName + (e.id ? '#' + e.id : '') + (e.className && typeof e.className === 'string' ? '.' + e.className.split(' ')[0] : '');
    });
    return p[0] + ',' + p[1] + ' -> ' + els.join(' > ');
  }));
})()