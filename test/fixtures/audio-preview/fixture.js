document.getElementById('qa-bubbles').innerHTML =
  window.LMAudioMessages.markup({
    direction: 'in',
    url: '/local-preview/audio/sample.wav',
    name: 'Contato fictício',
    time: '11:42',
    caption: '',
  }) +
  window.LMAudioMessages.markup({
    direction: 'out',
    url: '/local-preview/audio/sample.wav',
    name: 'Atendente de teste',
    time: '11:43',
    caption: '',
  });
window.LMAudioRecorder.attach({
  getStream: () =>
    new Promise((resolve) => setTimeout(() => resolve({ getTracks: () => [{ stop() {} }] }), 400)),
  createContext: () => ({
    resume: () => Promise.resolve(),
    createMediaStreamSource: () => ({}),
    close: () => Promise.resolve(),
  }),
  createEncoder: () => ({
    setOptions() {},
    startRecording() {},
    cancelRecording() {},
    finishRecording() {
      setTimeout(() => this.onComplete(this, new Blob(['local'], { type: 'audio/mpeg' })), 600);
    },
  }),
  upload: () => new Promise((resolve) => setTimeout(resolve, 600)),
  lock() {},
});
document
  .getElementById('qa-theme')
  .addEventListener(
    'click',
    () =>
      (document.documentElement.dataset.theme =
        document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark'),
  );
