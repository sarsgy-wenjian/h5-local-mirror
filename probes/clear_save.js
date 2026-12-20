(function () {
  var keys = ['GameSave', 'INIT_SAVE'];
  var before = {}, after = {};
  keys.forEach(function (k) {
    before[k] = (localStorage.getItem(k) || '').length;
    localStorage.removeItem(k);
    after[k] = localStorage.getItem(k) === null ? 'null' : 'exists';
  });
  return JSON.stringify({ before: before, after: after });
})()