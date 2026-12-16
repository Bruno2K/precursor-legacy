/* Attendance composition root: factories share only explicitly provided state and ports. */
(function () {
  'use strict';
  let started = false;
  function start() {
    if (started) return;
    const agent = { id: sessionStorage.getItem('fkid'), name: sessionStorage.getItem('fkname') };
    if (!agent.id || !agent.name) {
      window.location.href = 'index.html';
      return;
    }
    started = true;
    const $ = window.jQuery;
    const socket = window.LMTransport.getSocket();
    const state = { selectedMobile: '', canSwitchConversation: true };
    const elements = {
      atendeUsersDisplay: $('#userAtendeList'),
      inUsersDisplay: $('#userRecList'),
      outUsersDisplay: $('#userAtvList'),
      chatScreen: $('#chatPanel'),
      chatDefault: $('#chatDefault'),
    };
    const dependencies = {
      state,
      socket,
      agent,
      elements,
      $,
      security: window.LMSecurity,
      renderers: window.LMMessageRenderers,
      cards: window.LMContactCards,
      dates: window.LMAttendanceDates,
      composer: window.LMComposer,
      mediaDialog: window.LMMediaDialog,
      logout: window.LMLogout,
      palette: window.LMChatPalette,
    };
    const view = window.LMAttendanceConversationView.create(dependencies);
    const commands = window.LMAttendanceCommands.create({
      ...dependencies,
      mediaUpload: window.LMMediaUpload,
      localMode: !!window.LMRuntime?.localTestMode,
      uploadUrl: 'https://cdn.ubicuacloud.com/upload',
      fileUrl: 'https://cdn.ubicuacloud.com/file/',
    });
    socket.lmInlineErrors = new Set(['send_chat', 'bi-callinput', 'upd_cliInfo']);
    window.LMConnection?.attach(socket);
    window.LMPreferences?.attach(socket);
    window.LMAvatar?.attach(socket);
    window.LMOutbound?.attach(socket);
    window.LMContactEditor?.attach(socket, () => state.selectedMobile);
    $('#user-name').text(agent.name);
    window.LMAttendanceModals.mount($);
    window.LMAttendanceWorkspace.mount({ openChat: commands.openChat });
    window.LMAttendanceActions.mount({ ...dependencies, commands });
    window.LMAttendanceEvents.mount({ ...dependencies, commands, view });
    window.LMTeamWork?.mount({ socket, state });
    window.LMAttendanceRecording.mount({ state, commands, recorder: window.LMAudioRecorder });
  }
  window.LMAttendanceApplication = Object.freeze({ start });
  if (document.readyState === 'loading')
    document.addEventListener('DOMContentLoaded', start, { once: true });
  else start();
})();
