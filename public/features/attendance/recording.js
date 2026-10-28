(function () {
  'use strict';
  function mount({ state, commands, recorder }) {
    return recorder.attach({
      getStream: () => {
        if (!navigator.mediaDevices?.getUserMedia)
          return Promise.reject(new Error('Microfone indisponível'));
        return navigator.mediaDevices.getUserMedia({ audio: true, video: false });
      },
      createContext: () => new (window.AudioContext || window.webkitAudioContext)(),
      createEncoder: (source) =>
        new window.WebAudioRecorder(source, {
          workerDir: '../atendente/assets/js/dependencies/',
          encoding: 'mp3',
          numChannels: 2,
        }),
      upload: (file) => commands.uploadAudioFile(file),
      lock: (busy) => {
        state.canSwitchConversation = !busy;
      },
    });
  }
  window.LMAttendanceRecording = Object.freeze({ mount });
})();
