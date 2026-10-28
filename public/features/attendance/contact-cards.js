(function () {
  'use strict';
  const security = window.LMSecurity;
  function userListDiv(mobile, message, messageTime, protocolo, name) {
    mobile = security.identifier(mobile);
    message = security.escapeText(message);
    messageTime = security.escapeText(messageTime);
    protocolo = security.escapeText(protocolo);
    name = security.escapeText(name);

    let nameInfo;
    if (name != '' && name != null) {
      nameInfo = name;
    } else {
      nameInfo = '+' + mobile;
    }
    const component = `
      <button type="button" id="list${mobile}" class="user-list-item" data-open-chat="${mobile}">
        <span class="user-photo"><img src="/atendente/assets/images/avatarLog.png" alt="" class="user-list-item-avatar"><span id="notifyUser${mobile}" class="message-notify">1</span></span>
        <span class="user-list-item-text-group"><strong id="userInfoName${mobile}">${nameInfo}</strong><span id="lastMessage${mobile}" class="user-list-item-message-content">${message}</span><span class="op-card-meta"><span>${mobile}</span><span id="protocol${mobile}">${protocolo}</span></span></span>
        <span class="user-list-item-time-group"><span id="lastMessageTime${mobile}">${messageTime}</span><i class="fab fa-whatsapp" aria-label="WhatsApp"></i></span>
      </button>`;
    return component;
  }

  function userChatDiv(mobile) {
    mobile = security.identifier(mobile);

    const component = `
        <div id="chat${mobile}" class="chat-body-messages closedChat">
        </div>
    `;
    return component;
  }

  function questionsDiv(id, message) {
    id = security.identifier(id);
    message = security.escapeText(message);

    const component = `
        <button class="chat-info-group-buttons" data-quick-reply="${id}">
            <span id="question-${id}" class="chat-info-text">
                ${message}
            </span>
            <span class="elipisis">...</span>
        </button>
    `;
    return component;
  }

  window.LMContactCards = Object.freeze({ userListDiv, userChatDiv, questionsDiv });
})();
