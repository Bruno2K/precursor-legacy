(function (root) {
  'use strict';
  function escapeText(value) {
    var input = String(value == null ? '' : value).replace(
      /&#x([a-f0-9]+);/gi,
      function (all, code) {
        var n = parseInt(code, 16);
        return n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : all;
      },
    );
    return input.replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function safeUrl(value) {
    try {
      var url = new URL(String(value), root.location.origin);
      return ['https:', 'http:'].includes(url.protocol) ? escapeText(url.href) : '';
    } catch (_) {
      return '';
    }
  }
  function identifier(value) {
    return /^[a-zA-Z0-9_-]{1,100}$/.test(String(value)) ? String(value) : '';
  }
  function duration(seconds) {
    if (seconds == null || !Number.isFinite(Number(seconds))) return '—';
    var n = Math.max(0, Math.floor(Number(seconds)));
    return (
      String(Math.floor(n / 3600)).padStart(2, '0') +
      ':' +
      String(Math.floor((n % 3600) / 60)).padStart(2, '0') +
      ':' +
      String(n % 60).padStart(2, '0')
    );
  }
  function id() {
    return root.crypto.randomUUID();
  }
  root.LMSecurity = {
    escapeText: escapeText,
    safeUrl: safeUrl,
    identifier: identifier,
    duration: duration,
    id: id,
  };
  if (root.io) {
    var original = root.io.connect;
    root.io.connect = function () {
      var socket = original.apply(root.io, arguments);
      function authFailure(error) {
        if (error && error.message === 'UNAUTHENTICATED') {
          root.sessionStorage.clear();
          root.location.assign('index.html');
        }
      }
      socket.on('connect_error', authFailure);
      socket.on('error', function (error) {
        authFailure(typeof error === 'string' ? { message: error } : error);
      });
      socket.on('operation_error', function (payload) {
        if (socket.lmInlineErrors?.has(payload.event)) return;
        if (root.jQuery) root.jQuery('#loadingOverlay').hide();
        if (root.LMFeedback) {
          root.LMFeedback.notice(payload.message || 'Não foi possível concluir a operação.', {
            title: 'Não foi possível concluir',
            tone: 'error',
          });
          return;
        }
        var status = root.document.getElementById('lm-operation-status');
        if (!status) {
          status = root.document.createElement('div');
          status.id = 'lm-operation-status';
          status.setAttribute('role', 'alert');
          status.style.cssText =
            'position:fixed;bottom:16px;left:16px;z-index:9999;background:#fff;color:#8a1c1c;padding:12px;border:1px solid currentColor;max-width:600px';
          root.document.body.appendChild(status);
        }
        status.textContent = payload.message || 'Não foi possível concluir a operação.';
      });
      return socket;
    };
  }
  root.LMLogout = async function (loginPath) {
    try {
      await root.fetch('/auth/logout', { method: 'POST', credentials: 'same-origin' });
    } finally {
      root.LMComposer?.clearUser();
      try {
        const prefix = 'lm:draft:' + root.sessionStorage.getItem('fkid') + ':';
        for (const key of Object.keys(root.localStorage))
          if (key.startsWith(prefix)) root.localStorage.removeItem(key);
      } catch (_) {
        /* Storage may be unavailable. */
      }
      root.sessionStorage.clear();
      root.location.assign(typeof loginPath === 'string' ? loginPath : 'index.html');
    }
  };
})(window);
