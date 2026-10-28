(function () {
  'use strict';
  const security = window.LMSecurity;
  function messageReceipt(ack) {
    const pending = ![1, 2, 3].includes(ack);
    const label = pending
      ? 'Aguardando envio'
      : ack === 1
        ? 'Enviada'
        : ack === 2
          ? 'Entregue'
          : 'Lida';
    const shape = pending
      ? '<circle cx="12" cy="12" r="8"/><path d="M12 7v5l3 2"/>'
      : ack === 1
        ? '<path d="m5 12 4 4L19 6"/>'
        : '<path d="m2 12 4 4L16 6m-5 9 2 2L23 7"/>';
    return (
      '<span class="lm-message-receipt" data-receipt="' +
      (pending ? 'pending' : ack === 3 ? 'read' : 'sent') +
      '" role="img" aria-label="' +
      label +
      '"><svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">' +
      shape +
      '</svg></span>'
    );
  }
  function messageDate(date) {
    date = security.escapeText(date);

    let msg = "<center><div class='center' style='padding: 5px 0px; width: 120px;'>";
    msg +=
      "<div class='date-color' style='word-wrap: break-word; border-radius: 10px; padding: 4px'>";
    msg += "<center><i class='fa fa-calendar'></i> " + date + '</center>';
    msg += '</div></div></center>';

    return msg;
  }

  function messageRight(message, messageTime, ack, _agentName) {
    message = security.escapeText(message);
    messageTime = security.escapeText(messageTime);

    const ackDiv = messageReceipt(ack);
    const component = `
        <div class="chat-body-messages-block-right">
            ${message}
            <div class="lm-message-footer">
                <div class="chat-body-messages-block-right-time">
                    ${messageTime}
                </div>
                <div class="chat-body-messages-block-right-ack">
                    ${ackDiv}
                </div>
            </div>
        </div>
    `;
    return component;
  }

  function messageLeft(message, messageTime, _ack, _agentName) {
    message = security.escapeText(message);
    messageTime = security.escapeText(messageTime);

    const component = `
        <div class="chat-body-messages-block-left">
            ${message}
            <div class="chat-body-messages-block-left-time">
                ${messageTime}
            </div>
        </div>
    `;
    return component;
  }

  function messageImageRight(image, caption, messageTime, ack, _agentName) {
    image = security.safeUrl(image);
    caption = security.escapeText(caption);
    messageTime = security.escapeText(messageTime);

    const ackDiv = messageReceipt(ack);
    const component = `
        <div class="chat-body-messages-block-right">
            <a href="${image}" target="_blank">
                <img src="${image}" class="chat-body-messages-image" alt="">
            </a>
            <!--${caption}-->
            <div class="lm-image-footer">
                <div class="lm-message-footer">
                    <div class="chat-body-messages-block-right-time">
                        ${messageTime}
                    </div>
                    <div class="chat-body-messages-block-right-ack">
                        ${ackDiv}
                    </div>
                </div>
            </div>
        </div>
    `;
    return component;
  }

  function messageImageLeft(image, caption, messageTime, _agentName) {
    image = security.safeUrl(image);
    caption = security.escapeText(caption);
    messageTime = security.escapeText(messageTime);

    const component = `
        <div class="chat-body-messages-block-left">
            <a href="${image}" target="_blank">
                <img src="${image}" class="chat-body-messages-image" alt="">
            </a>
            ${caption}
            <div class="chat-body-messages-block-left-time">
                ${messageTime}
            </div>
        </div>
    `;
    return component;
  }

  function messageAudioRight(url, caption, messageTime, agentName) {
    return window.LMAudioMessages.markup({
      direction: 'out',
      url,
      caption,
      time: messageTime,
      name: agentName,
    });
  }
  function messageAudioLeft(url, caption, messageTime, agentName) {
    return window.LMAudioMessages.markup({
      direction: 'in',
      url,
      caption,
      time: messageTime,
      name: agentName,
    });
  }

  function messageAttachRight(url, caption, messageTime, agentName) {
    url = security.safeUrl(url);
    caption = security.escapeText(caption);
    messageTime = security.escapeText(messageTime);
    agentName = security.escapeText(agentName);

    const component = `
        <div class="chat-body-messages-block-right">
            <a href="${url}" target="_blank"><strong>Enviou um arquivo...</strong></a>
            ${caption}
            <div class="chat-body-messages-block-right-time">
                ${agentName} - ${messageTime}
            </div>
        </div>
    `;
    return component;
  }

  function messageAttachLeft(url, caption, messageTime, agentName) {
    url = security.safeUrl(url);
    caption = security.escapeText(caption);
    messageTime = security.escapeText(messageTime);
    agentName = security.escapeText(agentName);

    const component = `
        <div class="chat-body-messages-block-left">
            <a href="${url}" target="_blank"><strong>Enviou um arquivo...</strong></a>
            ${caption}
            <div class="chat-body-messages-block-left-time">
                ${agentName} - ${messageTime}
            </div>
        </div>
    `;
    return component;
  }

  window.LMMessageRenderers = Object.freeze({
    messageReceipt,
    messageDate,
    messageRight,
    messageLeft,
    messageImageRight,
    messageImageLeft,
    messageAudioRight,
    messageAudioLeft,
    messageAttachRight,
    messageAttachLeft,
  });
})();
