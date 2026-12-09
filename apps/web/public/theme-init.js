// Applies the saved theme before first paint so there is no flash. External file: the CSP forbids inline scripts.
(function () {
  var theme = 'system';
  var accent = 'forest';
  var density = 'comfortable';
  try {
    var saved = localStorage.getItem('vision-theme');
    if (saved === 'light' || saved === 'dark' || saved === 'system') theme = saved;
    var savedAccent = localStorage.getItem('elephant-accent');
    if (
      savedAccent === 'forest' ||
      savedAccent === 'graphite' ||
      savedAccent === 'teal' ||
      savedAccent === 'slate'
    ) {
      accent = savedAccent;
    }
    var savedDensity = localStorage.getItem('elephant-density');
    if (savedDensity === 'comfortable' || savedDensity === 'compact') {
      density = savedDensity;
    }
  } catch {
    /* storage unavailable: follow defaults */
  }
  var dark =
    theme === 'dark' || (theme === 'system' && matchMedia('(prefers-color-scheme: dark)').matches);
  var root = document.documentElement;
  root.classList.toggle('dark', dark);
  root.dataset.accent = accent;
  root.dataset.density = density;
  // Tokens from tokens.css. The module stylesheet has not loaded yet.
  var bg = dark ? '#1a1a19' : '#fbfaf8';
  var fg = dark ? '#eceae5' : '#1d1c1a';
  var link = dark ? '#71cb99' : '#174e43';
  root.style.colorScheme = dark ? 'dark' : 'light';
  root.style.backgroundColor = bg;
  root.style.color = fg;
  // `a` does not inherit color: the UA rule wins. Author origin beats that rule
  // even at element specificity, so a class on a link still wins. A <style>
  // element would need style-src 'unsafe-inline'. This file is already external.
  var sheet = new CSSStyleSheet();
  sheet.replaceSync('a{color:' + link + '}');
  document.adoptedStyleSheets = [sheet];
  // Hand the page back once a linked stylesheet has actually parsed. A tag
  // with an href is not enough: the rules are not applied yet, and that gap is
  // the user-agent link colour on white. Leaving the stand-in after the rules
  // arrive would pin the first theme over component colours.
  var release = function () {
    var loaded = false;
    for (var i = 0; i < document.styleSheets.length; i++) {
      var candidate = document.styleSheets[i];
      if (!candidate.href) continue;
      try {
        if (candidate.cssRules && candidate.cssRules.length) loaded = true;
      } catch {
        /* still loading, or not readable */
      }
    }
    if (!loaded) return false;
    root.style.backgroundColor = '';
    root.style.color = '';
    document.adoptedStyleSheets = [];
    return true;
  };
  if (!release()) {
    var observer = new MutationObserver(function () {
      if (release()) observer.disconnect();
    });
    observer.observe(document.documentElement, { childList: true, subtree: true });
    var timer = setInterval(function () {
      if (!release()) return;
      clearInterval(timer);
      observer.disconnect();
    }, 20);
  }
})();
