(function () {
  'use strict';
  const icons = {
    play: '<path d="m9 5 11 7-11 7Z"/>',
    pause: '<path d="M8 5v14M16 5v14"/>',
    more: '<circle cx="12" cy="5" r="1"/><circle cx="12" cy="12" r="1"/><circle cx="12" cy="19" r="1"/>',
  };
  const icon = (name) => `<svg viewBox="0 0 24 24" aria-hidden="true">${icons[name]}</svg>`;
  let active;
  function stamp(value) {
    if (!Number.isFinite(value) || value < 0) return '0:00';
    const seconds = Math.floor(value);
    return Math.floor(seconds / 60) + ':' + String(seconds % 60).padStart(2, '0');
  }
  function markup({ direction, url, caption, time, name }) {
    const escape = window.LMSecurity.escapeText;
    const source = window.LMSecurity.safeUrl(url);
    const author = escape(name || (direction === 'out' ? 'Você' : 'Contato'));
    const side = direction === 'out' ? 'right' : 'left';
    return `<div class="chat-body-messages-block-${side} lm-audio-bubble">
      <div class="lm-audio-player" data-audio-message role="group" aria-label="Mensagem de áudio de ${author}">
        <div class="lm-audio-heading"><span>Mensagem de voz</span><span class="lm-audio-kind">${direction === 'out' ? 'Você' : 'Contato'}</span></div>
        <audio controls preload="metadata" src="${source}" aria-label="Áudio de ${author}"></audio>
        <div class="lm-audio-controls" hidden>
          <button type="button" class="lm-audio-play" data-audio-play aria-label="Reproduzir áudio de ${author}">${icon('play')}</button>
          <div class="lm-audio-track"><input type="range" min="0" max="1000" value="0" step="1" disabled data-audio-seek aria-label="Posição do áudio"/><div class="lm-audio-times"><span data-audio-elapsed>0:00</span><span data-audio-duration>—</span></div></div>
          <button type="button" class="lm-audio-speed" data-audio-speed aria-label="Velocidade de reprodução: 1 vez">1×</button>
          
        </div>
        <details class="lm-audio-options" hidden><summary aria-label="Mais opções do áudio"><span>Opções do áudio</span><svg viewBox="0 0 24 24" aria-hidden="true"><path d="m8 10 4 4 4-4"/></svg></summary><div class="lm-audio-menu"><label><span>Volume</span><input type="range" min="0" max="1" value="1" step="0.05" data-audio-volume aria-label="Volume do áudio"/></label><a href="${source}" target="_blank" rel="noopener noreferrer">Abrir arquivo de áudio <span aria-hidden="true">↗</span></a></div></details>
        <p class="lm-audio-error" role="status" hidden></p>
      </div>
      ${caption ? `<p class="lm-audio-caption">${escape(caption)}</p>` : ''}
      <div class="chat-body-messages-block-${side}-time lm-audio-meta"><span>${author}</span><span>${escape(time)}</span></div>
    </div>`;
  }
  function enhance(root) {
    if (root.dataset.audioReady) return;
    root.dataset.audioReady = 'true';
    const audio = root.querySelector('audio'),
      play = root.querySelector('[data-audio-play]'),
      seek = root.querySelector('[data-audio-seek]'),
      speed = root.querySelector('[data-audio-speed]'),
      error = root.querySelector('.lm-audio-error');
    audio.hidden = true;
    root.querySelector('.lm-audio-controls').hidden = false;
    root.querySelector('.lm-audio-options').hidden = false;
    const author = audio.getAttribute('aria-label').replace(/^Áudio de /, '');
    function state() {
      const playing = !audio.paused && !audio.ended;
      root.dataset.state = playing ? 'playing' : 'paused';
      play.innerHTML = icon(playing ? 'pause' : 'play');
      play.setAttribute('aria-label', (playing ? 'Pausar' : 'Reproduzir') + ' áudio de ' + author);
    }
    function progress() {
      const valid = Number.isFinite(audio.duration) && audio.duration > 0;
      seek.disabled = !valid;
      const ratio = valid ? Math.min(1, Math.max(0, audio.currentTime / audio.duration)) : 0;
      seek.value = String(Math.round(ratio * 1000));
      seek.style.setProperty('--audio-progress', ratio * 100 + '%');
      seek.setAttribute(
        'aria-valuetext',
        stamp(audio.currentTime) + (valid ? ' de ' + stamp(audio.duration) : ''),
      );
      root.querySelector('[data-audio-elapsed]').textContent = stamp(audio.currentTime);
      root.querySelector('[data-audio-duration]').textContent = valid ? stamp(audio.duration) : '—';
    }
    function fail() {
      error.hidden = false;
      error.textContent = 'Áudio indisponível. Tente novamente ou abra o arquivo nas opções.';
      root.dataset.state = 'error';
      play.innerHTML = icon('play');
      play.setAttribute('aria-label', 'Tentar reproduzir áudio de ' + author);
    }
    play.addEventListener('click', async () => {
      if (!audio.paused) {
        audio.pause();
        return;
      }
      error.hidden = true;
      if (audio.error) audio.load();
      try {
        await audio.play();
      } catch (_) {
        fail();
      }
    });
    audio.addEventListener('play', () => {
      if (active && active !== audio) active.pause();
      active = audio;
      error.hidden = true;
      state();
    });
    for (const event of ['pause', 'ended']) audio.addEventListener(event, state);
    for (const event of ['loadedmetadata', 'durationchange', 'timeupdate', 'seeked'])
      audio.addEventListener(event, progress);
    audio.addEventListener('error', fail);
    seek.addEventListener('input', () => {
      if (Number.isFinite(audio.duration) && audio.duration > 0)
        audio.currentTime = (Number(seek.value) / 1000) * audio.duration;
      progress();
    });
    speed.addEventListener('click', () => {
      const rates = [1, 1.5, 2];
      audio.playbackRate = rates[(rates.indexOf(audio.playbackRate) + 1) % rates.length];
      speed.textContent = String(audio.playbackRate).replace('.', ',') + '×';
      speed.setAttribute(
        'aria-label',
        'Velocidade de reprodução: ' + String(audio.playbackRate).replace('.', ',') + ' vezes',
      );
    });
    root.querySelector('[data-audio-volume]').addEventListener('input', (event) => {
      audio.volume = Number(event.target.value);
    });
    const details = root.querySelector('details');
    details.addEventListener('toggle', () => {
      if (!details.open) return;
      document.querySelectorAll('.lm-audio-options[open]').forEach((other) => {
        if (other !== details) other.open = false;
      });
      const boundary = root.closest('.chat-body-messages,.modal-body,.sim-messages');
      if (boundary) {
        const viewport = boundary.getBoundingClientRect(),
          panel = details.getBoundingClientRect();
        if (panel.bottom > viewport.bottom - 8)
          boundary.scrollTop += panel.bottom - viewport.bottom + 8;
        else if (panel.top < viewport.top + 8) boundary.scrollTop -= viewport.top + 8 - panel.top;
      }
    });
    details.addEventListener('keydown', (event) => {
      if (event.key === 'Escape') {
        details.open = false;
        details.querySelector('summary').focus();
        event.stopPropagation();
      }
    });
    state();
    progress();
  }
  function scan() {
    document.querySelectorAll('[data-audio-message]:not([data-audio-ready])').forEach(enhance);
    if (active && !active.isConnected) {
      active.pause();
      active = null;
    }
  }
  function initialize() {
    scan();
    new MutationObserver(scan).observe(document.body, { childList: true, subtree: true });
    document.addEventListener('click', (event) =>
      document.querySelectorAll('.lm-audio-options[open]').forEach((details) => {
        if (!details.contains(event.target)) details.open = false;
      }),
    );
    window.addEventListener('pagehide', () => active?.pause());
  }
  window.LMAudioMessages = { markup, enhance };
  if (document.readyState === 'loading')
    document.addEventListener('DOMContentLoaded', initialize, { once: true });
  else initialize();
})();
