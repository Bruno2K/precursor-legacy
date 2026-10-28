/* Composition adapter over the existing message renderers, used by supervisor histories. */
(function () {
  'use strict';
  function element({
    direction = 'in',
    type = 'chat',
    text = '',
    url = '',
    caption = '',
    time = '',
    author = '',
    dateTime,
    ack,
  }) {
    const out = direction === 'out',
      safe = typeof url === 'string' && url.trim() ? window.LMSecurity.safeUrl(url) : '';
    let html;
    if (type === 'image' && safe)
      html = out
        ? window.LMMessageRenderers.messageImageRight(url, caption, time, ack, author)
        : window.LMMessageRenderers.messageImageLeft(url, caption, time, author);
    else if (['audio', 'ptt'].includes(type) && safe)
      html = out
        ? window.LMMessageRenderers.messageAudioRight(url, caption, time, author)
        : window.LMMessageRenderers.messageAudioLeft(url, caption, time, author);
    else if (['document', 'pdf', 'txt'].includes(type) && safe)
      html = out
        ? window.LMMessageRenderers.messageAttachRight(url, caption, time, author)
        : window.LMMessageRenderers.messageAttachLeft(url, caption, time, author);
    else
      html = out
        ? window.LMMessageRenderers.messageRight(
            text || caption || (!safe ? 'Conteúdo indisponível.' : ''),
            time,
            ack,
            author,
          )
        : window.LMMessageRenderers.messageLeft(
            text || caption || (!safe ? 'Conteúdo indisponível.' : ''),
            time,
            ack,
            author,
          );
    const template = document.createElement('template');
    template.innerHTML = html;
    const node = template.content.firstElementChild;
    if (!(['audio', 'ptt'].includes(type) && safe)) {
      const name = document.createElement('strong');
      name.className = 'lm-message-author';
      name.textContent = author;
      node.prepend(name);
    }
    if (type === 'image' && out && caption) {
      const p = document.createElement('p');
      p.textContent = caption;
      node.querySelector('.lm-image-footer').before(p);
    }
    if (type === 'video' && safe) {
      const video = document.createElement('video');
      video.controls = true;
      video.preload = 'metadata';
      video.src = url;
      node.querySelector('.lm-message-footer,.chat-body-messages-block-left-time')?.before(video);
    }
    const existing = node.querySelector(
      ['audio', 'ptt'].includes(type) && safe
        ? '.lm-audio-meta>span:last-child'
        : '.chat-body-messages-block-right-time,.chat-body-messages-block-left-time',
    );
    if (existing) {
      const stamp = document.createElement('time');
      stamp.className = existing.className;
      stamp.textContent = time;
      if (dateTime) stamp.dateTime = dateTime;
      existing.replaceWith(stamp);
    }
    node.querySelectorAll('a').forEach((a) => (a.rel = 'noopener noreferrer'));
    return node;
  }
  window.LMBubbles = { element };
})();
