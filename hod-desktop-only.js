/* Hues of Dispositions is made for computers: on a touch-only device (phones, tablets) it is too heavy
   (GPU effects every frame, long videos, tracking), so the page sends you to a short note instead of
   loading the engine. Runs first in <head>, before anything heavy is fetched. */
(function () {
  'use strict';
  var touchOnly = window.matchMedia && matchMedia('(hover: none) and (pointer: coarse)').matches;
  var onNote = /desktop-only\.html$/.test(location.pathname);
  if (touchOnly && !onNote) { location.replace('desktop-only.html'); return; }
  if (onNote) {
    document.addEventListener('DOMContentLoaded', function () {
      var back = document.getElementById('back');
      if (back) back.addEventListener('click', function () {
        if (history.length > 1) history.back(); else location.href = '../';
      });
    });
  }
})();
