(function () {
  try {
    var hasCC = typeof cc !== 'undefined' && !!cc.director;
    var s = hasCC ? cc.director.getScene() : null;
    return JSON.stringify({
      scene: s ? s.name : null,
      frames: hasCC ? cc.director.getTotalFrames() : null,
      paused: hasCC ? cc.director.isPaused() : null,
      vis: document.visibilityState,
      hasCC: hasCC,
      w: window.innerWidth,
      h: window.innerHeight,
      dpr: window.devicePixelRatio
    });
  } catch (e) { return JSON.stringify({ err: String(e) }); }
})()