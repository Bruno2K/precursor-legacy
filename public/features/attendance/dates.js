/* Dates in attendance are displayed in the browser timezone; server timestamps remain intact. */
(function () {
  'use strict';
  const pad = (value) => String(value).padStart(2, '0');
  function dateConvert(value) {
    const date = new Date(value);
    return pad(date.getHours()) + ':' + pad(date.getMinutes());
  }
  function dateTimeConvert(value) {
    const date = new Date(value),
      today = new Date();
    const time = dateConvert(date);
    const sameDay =
      date.getFullYear() === today.getFullYear() &&
      date.getMonth() === today.getMonth() &&
      date.getDate() === today.getDate();
    return sameDay ? time : time + ' ' + date.getDate() + '/' + (date.getMonth() + 1);
  }
  function convertDate(value) {
    const date = new Date(value);
    return [pad(date.getDate()), pad(date.getMonth() + 1), date.getFullYear()].join('/');
  }
  function getTime() {
    return dateConvert(new Date());
  }
  window.LMAttendanceDates = Object.freeze({ dateConvert, dateTimeConvert, convertDate, getTime });
})();
