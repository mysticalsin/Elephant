// Applies the saved theme before first paint so there is no flash. External file: the CSP forbids inline scripts.
(function () {
  var theme = 'system';
  try {
    var saved = localStorage.getItem('vision-theme');
    if (saved === 'light' || saved === 'dark' || saved === 'system') theme = saved;
  } catch {
    /* storage unavailable: follow the system */
  }
  var dark =
    theme === 'dark' || (theme === 'system' && matchMedia('(prefers-color-scheme: dark)').matches);
  var root = document.documentElement;
  root.classList.toggle('dark', dark);
  // Tokens from tokens.css. The module stylesheet has not loaded yet.
  // color-scheme alone turns the UA link colour to #9e9eff on the white canvas.
  var bg = dark ? '#17121a' : '#f4f1f6';
  var fg = dark ? '#f4f1f6' : '#17121a';
  var link = dark ? '#c9a3f0' : '#6600ae';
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
