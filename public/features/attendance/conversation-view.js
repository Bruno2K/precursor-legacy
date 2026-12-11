(function () {
  'use strict';
  function create({ $, elements, renderers, cards, dates }) {
    const { atendeUsersDisplay, inUsersDisplay, outUsersDisplay, chatDefault } = elements;
    const {
      messageDate,
      messageRight,
      messageLeft,
      messageImageRight,
      messageImageLeft,
      messageAudioRight,
      messageAudioLeft,
      messageAttachRight,
      messageAttachLeft,
    } = renderers;
    const { userListDiv, userChatDiv } = cards;
    const { dateConvert, dateTimeConvert, convertDate } = dates;
    function arrangeUserChat(contacts, logs) {
      const contactsLength = contacts.length;
      const logsLength = logs.length;
      for (let contactIndex = 0; contactIndex < contactsLength; contactIndex++) {
        let userLastMsg, userLastMsgTime;
        for (let reverseIndex = 1; reverseIndex <= logsLength; reverseIndex++) {
          if (logs[logsLength - reverseIndex].sessionid == contacts[contactIndex].sessionid) {
            if (logs[logsLength - reverseIndex].msgtype == 'chat') {
              userLastMsg = logs[logsLength - reverseIndex].msgtext;
            } else if (logs[logsLength - reverseIndex].msgtype == 'transfer') {
              userLastMsg = 'Atendimento transferido...';
            } else {
              userLastMsg = 'Enviou um arquivo...';
            }
            userLastMsgTime = logs[logsLength - reverseIndex].dt;
            break;
          }
        }

        if (!userLastMsg) {
          userLastMsg = '';
        }
        if (!userLastMsgTime) {
          userLastMsgTime = '';
        } else {
          userLastMsgTime = dateConvert(userLastMsgTime);
        }

        const userMobile = contacts[contactIndex].mobile;
        const userAtendir = contacts[contactIndex].atendir;
        const userName = contacts[contactIndex].name;
        let protocol = contacts[contactIndex].protocolo;
        if (!protocol) {
          protocol = '-';
        }

        const userChat = $('#list' + userMobile);
        const userChatDisplay = $('#chat' + userMobile);

        if (userChat.length == 0) {
          const userChatComponent = userListDiv(
            userMobile,
            userLastMsg,
            userLastMsgTime,
            protocol,
            userName,
          );
          if (
            logs.filter(
              (element) =>
                element.sessionid == contacts[contactIndex].sessionid && element.msgdir == 'o',
            ).length > 0
          ) {
            atendeUsersDisplay.append(userChatComponent);
          } else {
            if (userAtendir == 'in') {
              inUsersDisplay.append(userChatComponent);
            } else if (userAtendir == 'out') {
              outUsersDisplay.append(userChatComponent);
            }
          }
        }

        if (userChatDisplay.length == 0) {
          chatDefault.first().after(userChatDiv(userMobile));
        }
        const chat = document.getElementById('chat' + userMobile);
        if (chat && contacts[contactIndex].sessionid)
          chat.dataset.sessionId = contacts[contactIndex].sessionid;
      }

      const usersInService = contacts.length;
      $('#usersInService').text(usersInService);
    }

    function answerNewQueue(payload) {
      const userMobile = payload.mobile;
      const userName = payload.name;
      const protocol = payload.protocol;

      if (userMobile != null) {
        const userChatComponent = userListDiv(userMobile, '', '', protocol, userName);
        inUsersDisplay.append(userChatComponent);
        const userChatDisplayComponent = userChatDiv(userMobile);

        const userChatComponentDisplay = document.getElementById('chat' + userMobile);
        if (userChatComponentDisplay == null) {
          chatDefault.first().after(userChatDisplayComponent);
        }
        const chat = document.getElementById('chat' + userMobile);
        if (chat && payload.sessionid) chat.dataset.sessionId = payload.sessionid;
      }
    }

    function historyMessage(contacts, logs, area) {
      logs = logs.map((entry) => ({ ...entry }));
      const contactsLength = contacts.length;
      const logsLength = logs.length;
      let dtdiff = 0;

      for (let contactIndex = 0; contactIndex < contactsLength; contactIndex++) {
        if (area == 'chatPannel') {
          $('#chat' + contacts[contactIndex].mobile).empty();
        } else if (area == 'chatHistory') {
          $('#chatHistory').empty();
        }
      }

      for (let messageIndex = 0; messageIndex < logsLength; messageIndex++) {
        const messageTime = dateTimeConvert(logs[messageIndex].recordedAt || logs[messageIndex].dt);
        for (let contactIndex = 0; contactIndex < contactsLength; contactIndex++) {
          let messageComponent, checkText;

          if (
            logs[messageIndex].sessionid != '1' &&
            (contacts[contactIndex].sessionid == logs[messageIndex].sessionid ||
              contacts[contactIndex].sessionBot == logs[messageIndex].sessionid ||
              contacts[contactIndex].sessionBotCcs == logs[messageIndex].sessionid)
          ) {
            if (logs[messageIndex].msgdir === 'i') {
              checkText = logs[messageIndex].msgtext;

              if (checkText && checkText.indexOf('filemanager.gupshup.io') > 0) {
                checkText = JSON.parse(checkText.replace(/\\/g, ''));
                switch (checkText.mime_type) {
                  case 'application/pdf':
                    logs[messageIndex].msgtype = 'pdf';
                    logs[messageIndex].msgurl = checkText.file;
                    checkText.msgtype = 'pdf';
                    break;
                  case 'text/plain':
                    logs[messageIndex].msgtype = 'txt';
                    logs[messageIndex].msgurl = checkText.file;
                    checkText.msgtype = 'txt';
                    break;
                  default:
                    break;
                }
              }

              let userLeftName = '';
              if (logs[messageIndex].fromname) {
                userLeftName = logs[messageIndex].fromname;
              } else if (contacts[contactIndex].name) {
                userLeftName = contacts[contactIndex].name;
              } else {
                userLeftName = contacts[contactIndex].mobile;
              }

              if (!logs[messageIndex].msgcaption) {
                logs[messageIndex].msgcaption = '';
              } else if (
                logs[messageIndex].msgcaption &&
                logs[messageIndex].msgcaption == 'arquivo'
              ) {
                logs[messageIndex].msgcaption = '';
              }

              if (
                logs[messageIndex].msgtype === 'chat' &&
                checkText.mime_type != 'application/pdf'
              ) {
                messageComponent = messageLeft(
                  logs[messageIndex].msgtext,
                  messageTime,
                  logs[messageIndex].ack,
                  userLeftName,
                );
              } else if (logs[messageIndex].msgtype === 'image') {
                messageComponent = messageImageLeft(
                  logs[messageIndex].msgurl,
                  logs[messageIndex].msgcaption,
                  messageTime,
                  userLeftName,
                );
              } else if (
                logs[messageIndex].msgtype == 'audio' ||
                logs[messageIndex].msgtype == 'ptt'
              ) {
                messageComponent = messageAudioLeft(
                  logs[messageIndex].msgurl,
                  '',
                  messageTime,
                  userLeftName,
                );
              } else if (checkText && checkText.mime_type == 'application/pdf') {
                messageComponent = messageAttachLeft(
                  checkText.file,
                  logs[messageIndex].msgcaption,
                  messageTime,
                  userLeftName,
                );
              } else {
                messageComponent = messageAttachLeft(
                  logs[messageIndex].msgurl,
                  logs[messageIndex].msgcaption,
                  messageTime,
                  userLeftName,
                );
              }
            } else if (logs[messageIndex].msgdir === 'o') {
              if (
                logs[messageIndex].msgtype === 'chat' ||
                logs[messageIndex].msgtype === 'transfer'
              ) {
                messageComponent = messageRight(
                  logs[messageIndex].msgtext,
                  messageTime,
                  logs[messageIndex].ack,
                  logs[messageIndex].fromname,
                );
              } else if (logs[messageIndex].msgtype === 'image') {
                messageComponent = messageImageRight(
                  logs[messageIndex].msgurl,
                  logs[messageIndex].msgcaption,
                  messageTime,
                  logs[messageIndex].ack,
                  logs[messageIndex].fromname,
                );
              } else if (
                logs[messageIndex].msgtype == 'audio' ||
                logs[messageIndex].msgtype == 'ptt'
              ) {
                messageComponent = messageAudioRight(
                  logs[messageIndex].msgurl,
                  '',
                  messageTime,
                  logs[messageIndex].fromname,
                );
              } else {
                messageComponent = messageAttachRight(
                  logs[messageIndex].msgurl,
                  logs[messageIndex].msgcaption,
                  messageTime,
                  logs[messageIndex].fromname,
                );
              }
            }
            if (area == 'chatPannel') {
              $('#chat' + contacts[contactIndex].mobile).append(messageComponent);
            } else if (area == 'chatHistory') {
              const dtin = new Date(logs[messageIndex].recordedAt || logs[messageIndex].dt);
              const dtprint = convertDate(dtin);
              if (dtdiff !== dtprint) {
                dtdiff = dtprint;
                let msgdt = '';
                msgdt += messageDate(dtprint);
                $('#chatHistory').append(msgdt);
              }

              $('#chatHistory').append(messageComponent);
            }
          }
        }
      }
    }
    return Object.freeze({ arrangeUserChat, answerNewQueue, historyMessage });
  }
  window.LMAttendanceConversationView = Object.freeze({ create });
})();
