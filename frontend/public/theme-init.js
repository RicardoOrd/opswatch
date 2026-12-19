/* Loaded synchronously in <head>, before the first paint, so there is no flash of the wrong theme.
   "system" means no attribute: color-scheme follows prefers-color-scheme. */
(function () {
  "use strict";
  var KEY = "ow-theme";
  function read() {
    try {
      var v = localStorage.getItem(KEY);
      return v === "light" || v === "dark" ? v : "system";
    } catch (e) {
      return "system";
    }
  }
  function apply(choice) {
    var root = document.documentElement;
    if (choice === "light" || choice === "dark") root.setAttribute("data-theme", choice);
    else root.removeAttribute("data-theme");
  }
  apply(read());
  window.OWTheme = {
    get: read,
    set: function (choice) {
      try {
        if (choice === "system") localStorage.removeItem(KEY);
        else localStorage.setItem(KEY, choice);
      } catch (e) { /* storage blocked: the choice lasts until the page closes */ }
      var root = document.documentElement;
      var calm = !matchMedia("(prefers-reduced-motion: reduce)").matches;
      if (calm) root.classList.add("theming");
      apply(choice);
      if (calm) setTimeout(function () { root.classList.remove("theming"); }, 260);
    },
  };
})();
