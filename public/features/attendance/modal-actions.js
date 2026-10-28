(function () {
  'use strict';
  function mount($) {
    const controls = $('.close, .close-icon');
    const close = (event) => $(event.target).closest('.modal').fadeOut('fast');
    controls.on('click', close);
    return () => controls.off('click', close);
  }
  window.LMAttendanceModals = Object.freeze({ mount });
})();
