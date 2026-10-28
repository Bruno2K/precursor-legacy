/* Lucide 1.61.0 — ISC; see lucide-license.txt. Selected local SVG assets only. */
(function () {
  'use strict';
  const icons = {
    paperclip:
      '<path d="m16 6-8.414 8.586a2 2 0 0 0 2.829 2.829l8.414-8.586a4 4 0 1 0-5.657-5.657l-8.379 8.551a6 6 0 1 0 8.485 8.485l8.379-8.551" />',
    mic: '<path d="M12 19v3" />\n  <path d="M19 10v2a7 7 0 0 1-14 0v-2" />\n  <rect x="9" y="2" width="6" height="13" rx="3" />',
    'send-horizontal':
      '<path d="M3.714 3.048a.498.498 0 0 0-.683.627l2.843 7.627a2 2 0 0 1 0 1.396l-2.842 7.627a.498.498 0 0 0 .682.627l18-8.5a.5.5 0 0 0 0-.904z" />\n  <path d="M6 12h16" />',
    'log-out':
      '<path d="m16 17 5-5-5-5" />\n  <path d="M21 12H9" />\n  <path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4" />',
    plus: '<path d="M5 12h14" />\n  <path d="M12 5v14" />',
    'user-round-plus':
      '<path d="M2 21a8 8 0 0 1 13.292-6" />\n  <circle cx="10" cy="8" r="5" />\n  <path d="M19 16v6" />\n  <path d="M22 19h-6" />',
    headset:
      '<path d="M3 11h3a2 2 0 0 1 2 2v3a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-5Zm0 0a9 9 0 1 1 18 0m0 0v5a2 2 0 0 1-2 2h-1a2 2 0 0 1-2-2v-3a2 2 0 0 1 2-2h3Z" />\n  <path d="M21 16v2a4 4 0 0 1-4 4h-5" />',
    search: '<path d="m21 21-4.34-4.34" />\n  <circle cx="11" cy="11" r="8" />',
    history:
      '<path d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8" />\n  <path d="M3 3v5h5" />\n  <path d="M12 7v5l4 2" />',
    'arrow-left-right':
      '<path d="M8 3 4 7l4 4" />\n  <path d="M4 7h16" />\n  <path d="m16 21 4-4-4-4" />\n  <path d="M20 17H4" />',
    check: '<path d="M20 6 9 17l-5-5" />',
    'panels-top-left':
      '<rect width="18" height="18" x="3" y="3" rx="2" />\n  <path d="M3 9h18" />\n  <path d="M9 21V9" />',
    menu: '<path d="M4 5h16" />\n  <path d="M4 12h16" />\n  <path d="M4 19h16" />',
    'arrow-left': '<path d="m12 19-7-7 7-7" />\n  <path d="M19 12H5" />',
    calendar:
      '<path d="M8 2v3" />\n  <path d="M16 2v3" />\n  <rect x="3" y="3" width="18" height="18" rx="2" />\n  <path d="M3 9h18" />',
    'triangle-alert':
      '<path d="m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3" />\n  <path d="M12 9v4" />\n  <path d="M12 17h.01" />',
    info: '<circle cx="12" cy="12" r="10" />\n  <path d="M12 16v-4" />\n  <path d="M12 8h.01" />',
    pencil:
      '<path d="M21.174 6.812a1 1 0 0 0-3.986-3.987L3.842 16.174a2 2 0 0 0-.5.83l-1.321 4.352a.5.5 0 0 0 .623.622l4.353-1.32a2 2 0 0 0 .83-.497z" />\n  <path d="m15 5 4 4" />',
    'check-check': '<path d="M18 6 7 17l-5-5" />\n  <path d="m22 10-7.5 7.5L13 16" />',
    'messages-square':
      '<path d="M16 10a2 2 0 0 1-2 2H6.828a2 2 0 0 0-1.414.586l-2.202 2.202A.71.71 0 0 1 2 14.286V4a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2z" />\n  <path d="M20 9a2 2 0 0 1 2 2v10.286a.71.71 0 0 1-1.212.502l-2.202-2.202A2 2 0 0 0 17.172 19H10a2 2 0 0 1-2-2v-1" />',
    heart:
      '<path d="M2 9.5a5.5 5.5 0 0 1 9.591-3.676.56.56 0 0 0 .818 0A5.49 5.49 0 0 1 22 9.5c0 2.29-1.5 4-3 5.5l-5.492 5.313a2 2 0 0 1-3 .019L5 15c-1.5-1.5-3-3.2-3-5.5" />',
    'users-round':
      '<path d="M18 21a8 8 0 0 0-16 0" />\n  <circle cx="10" cy="8" r="5" />\n  <path d="M22 20c0-3.37-2-6.5-4-8a5 5 0 0 0-.45-8.3" />',
    x: '<path d="M18 6 6 18" />\n  <path d="m6 6 12 12" />',
    'user-round-pen':
      '<path d="M2 21a8 8 0 0 1 10.821-7.487" />\n  <path d="M21.378 16.626a1 1 0 0 0-3.004-3.004l-4.01 4.012a2 2 0 0 0-.506.854l-.837 2.87a.5.5 0 0 0 .62.62l2.87-.837a2 2 0 0 0 .854-.506z" />\n  <circle cx="10" cy="8" r="5" />',
  };
  const legacy = {
    'fa-paperclip': 'paperclip',
    'fa-microphone': 'mic',
    'fa-paper-plane': 'send-horizontal',
    'fa-sign-out-alt': 'log-out',
    'fa-plus': 'user-round-plus',
    'fa-headset': 'headset',
    'fa-search': 'search',
    'fa-history': 'history',
    'fa-exchange-alt': 'arrow-left-right',
    'fa-check': 'check',
    'fa-columns': 'panels-top-left',
    'fa-bars': 'menu',
    'fa-arrow-left': 'arrow-left',
    'fa-calendar': 'calendar',
    'fa-exclamation': 'triangle-alert',
    'fa-info': 'info',
    'fa-edit': 'pencil',
    'fa-comments': 'messages-square',
    'fa-heart': 'heart',
    'fa-people-arrows': 'users-round',
    'fa-times': 'x',
    'fa-user-edit': 'user-round-pen',
    'fa-user-plus': 'user-round-plus',
  };
  function render(root = document) {
    const nodes = [
      ...(root.matches?.('i[class], [data-icon]') ? [root] : []),
      ...root.querySelectorAll('i[class], [data-icon]'),
    ];
    for (const node of nodes) {
      const name =
        node.dataset.icon || Object.entries(legacy).find(([c]) => node.classList.contains(c))?.[1];
      if (!icons[name] || node.tagName.toLowerCase() === 'svg') continue;
      const template = document.createElement('template');
      template.innerHTML =
        '<svg class="lm-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">' +
        icons[name] +
        '</svg>';
      node.replaceWith(template.content.firstElementChild);
    }
  }
  function start() {
    render();
    new MutationObserver((records) => {
      for (const record of records)
        for (const node of record.addedNodes) if (node.nodeType === 1) render(node);
    }).observe(document.body, { childList: true, subtree: true });
  }
  window.LMIcons = { render };
  if (document.readyState === 'loading')
    document.addEventListener('DOMContentLoaded', start, { once: true });
  else start();
})();
