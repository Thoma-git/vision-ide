// @ts-check
// The chosen theme, set before the page is drawn so it never flashes (VISION §19 H16). A
// plain script on purpose: modules run later. It is kept in a cookie rather than
// localStorage, because the server's port changes and cookies don't look at ports.
(() => {
  const chosen = /(?:^|; )vi_theme=(light|dark)/.exec(document.cookie);
  if (chosen) document.documentElement.dataset.theme = chosen[1];
})();
