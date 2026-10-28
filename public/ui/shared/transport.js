(function () {
  'use strict';
  let socket;
  function getSocket() {
    if (!socket) socket = window.io.connect();
    return socket;
  }
  window.LMTransport = Object.freeze({ getSocket });
})();
