(function () {
  'use strict';
  function draw(time) {
    const seconds = Math.max(0, Math.floor((Date.now() - Number(time.dataset.workEntered)) / 1000));
    time.textContent = [Math.floor(seconds / 3600), Math.floor((seconds % 3600) / 60), seconds % 60]
      .map((value) => String(value).padStart(2, '0'))
      .join(':');
  }
  function clock(entered) {
    const time = document.createElement('time');
    time.dateTime = new Date(Number(entered)).toISOString();
    time.dataset.workEntered = entered;
    draw(time);
    return time;
  }
  setInterval(() => {
    if (!document.hidden) document.querySelectorAll('time[data-work-entered]').forEach(draw);
  }, 1000);
  const reason = {
    owner_revoked: 'Conta do titular desligada',
    team_retired: 'Equipe desativada pelo gestor',
    no_coverage: 'Equipe original sem cobertura na chegada',
    contingency_unavailable: 'Sem cobertura no destino e na contingência',
  };
  window.LMWorkWait = Object.freeze({ clock, reason });
})();
