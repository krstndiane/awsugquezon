// Runs before the first paint: decides between the 3D story and the still page.
(function () {
  var still =
    matchMedia('(prefers-reduced-motion: reduce)').matches ||
    (navigator.connection && navigator.connection.saveData) ||
    (navigator.deviceMemory && navigator.deviceMemory < 4) ||
    !window.WebGL2RenderingContext;
  if (!still) document.documentElement.classList.add('grove');
})();
