(function () {
  'use strict';
  if (window.LMRuntime?.messagingProvider === 'baileys')
    document.querySelector('[data-rules-legacy]').hidden = true;
})();
