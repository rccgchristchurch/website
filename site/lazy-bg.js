// Loads background photos marked data-cce-bg after the page has finished loading,
// so the home slideshow shows its first photo quickly and fetches the others in the background.
// Skipped when the visitor prefers reduced motion (the slideshow does not advance then).
(function () {
  if (window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  var ready = false;
  function apply() {
    if (!ready) return;
    document.querySelectorAll('[data-cce-bg]').forEach(function (el) {
      var url = "url('" + el.getAttribute('data-cce-bg') + "')";
      if (el.style.backgroundImage !== url && el.style.backgroundImage.indexOf(el.getAttribute('data-cce-bg')) === -1) el.style.backgroundImage = url;
    });
  }
  window.addEventListener('load', function () {
    setTimeout(function () { ready = true; apply(); }, 1500);
  });
  // The page re-renders when visitors move between sections; re-apply to new slideshow layers.
  new MutationObserver(apply).observe(document.documentElement, { childList: true, subtree: true });
})();
