/* Applique le thème avant le premier rendu (évite l'éclair). Le site est clair par défaut ;
   « sombre » ou « suivre le système » ne s'appliquent que si l'étudiant les a choisis. */
(function () {
  try {
    var t = localStorage.getItem('rv-theme');
    var root = document.documentElement;
    if (t === 'auto') root.removeAttribute('data-theme');
    else root.setAttribute('data-theme', t === 'dark' ? 'dark' : 'light');
    var m = document.querySelector('meta[name="theme-color"]');
    if (m) m.setAttribute('content', t === 'dark' ? '#000000' : '#f2f5fb');
  } catch (e) {}
})();
