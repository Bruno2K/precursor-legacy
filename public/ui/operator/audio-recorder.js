(function () {
  'use strict';
  function attach({ getStream, createContext, createEncoder, upload, lock }) {
    const get = (id) => document.getElementById(id);
    const panel = get('lm-recorder'),
      host = panel.closest('.chat-body-input');
    const trigger = get('buttonSendAudio'),
      cancel = get('button-cancel-audio'),
      send = get('button-send-audio');
    const title = get('lm-recorder-title'),
      help = get('lm-recorder-help');
    const inputs = [
      ...host.querySelectorAll(
        '#attachMediaButton,#messageInputBox,#buttonSendAudio,#sendMessageButton',
      ),
    ];
    let state = 'idle',
      generation = 0,
      stream,
      context,
      encoder,
      timer,
      started = 0,
      saved = [],
      file;
    const labels = {
      requesting: ['Abrindo microfone', 'Autorize o acesso ao microfone no navegador.'],
      recording: ['Gravando sua mensagem', 'Ao concluir, o áudio será enviado à conversa.'],
      encoding: ['Preparando o áudio', 'Aguarde enquanto a gravação é processada.'],
      sending: [
        'Enviando o arquivo',
        'Aguarde a conclusão. O recebimento pelo contato depende do canal.',
      ],
    };
    function show(next, message) {
      state = next;
      host.dataset.audioState = next;
      panel.dataset.state = next;
      panel.hidden = next === 'idle';
      panel.setAttribute('aria-busy', String(['requesting', 'encoding', 'sending'].includes(next)));
      title.textContent =
        labels[next]?.[0] || (file ? 'Não foi possível enviar' : 'Microfone indisponível');
      help.textContent =
        message || labels[next]?.[1] || 'Confira o acesso ao microfone e tente novamente.';
      send.disabled = !['recording', 'error'].includes(next);
      send.querySelector('span').textContent =
        next === 'error' ? (file ? 'Tentar enviar' : 'Tentar novamente') : 'Concluir e enviar';
      cancel.disabled = next === 'sending';
      panel.querySelector('.lm-recorder-live span').textContent =
        {
          requesting: 'Aguardando permissão',
          recording: 'Microfone ativo',
          encoding: 'Microfone desligado',
          sending: 'Arquivo em envio',
          error: 'Gravação interrompida',
        }[next] || 'Gravação de áudio';
    }
    function tracks() {
      stream?.getTracks().forEach((track) => track.stop());
      stream = null;
    }
    function release() {
      clearInterval(timer);
      tracks();
      try {
        const closing = context?.close();
        closing?.catch?.(() => {});
      } catch (_) {
        /* Already closed. */
      }
      context = null;
    }
    function reset() {
      generation++;
      release();
      encoder = null;
      file = null;
      saved.forEach(([node, disabled]) => {
        node.disabled = disabled;
      });
      saved = [];
      lock(false);
      show('idle');
      trigger.focus();
    }
    function failure(message) {
      release();
      show('error', message);
      cancel.focus();
    }
    function tick() {
      const seconds = Math.max(0, Math.floor((performance.now() - started) / 1000));
      get('minuteTimer').textContent = String(Math.floor(seconds / 60)).padStart(2, '0');
      get('secondTimer').textContent = String(seconds % 60).padStart(2, '0');
    }
    async function deliver() {
      const token = generation;
      show('sending');
      try {
        await upload(file);
        if (token === generation) reset();
      } catch (_) {
        if (token === generation)
          failure('O arquivo não foi enviado. Tente novamente ou descarte esta gravação.');
      }
    }
    async function start() {
      if (!['idle', 'error'].includes(state)) return;
      if (file) {
        deliver();
        return;
      }
      const token = ++generation;
      if (!saved.length) saved = inputs.map((node) => [node, node.disabled]);
      inputs.forEach((node) => {
        node.disabled = true;
      });
      lock(true);
      get('minuteTimer').textContent = '00';
      get('secondTimer').textContent = '00';
      show('requesting');
      cancel.focus();
      try {
        const granted = await getStream();
        if (token !== generation) {
          granted.getTracks().forEach((track) => track.stop());
          return;
        }
        stream = granted;
        context = createContext();
        await context.resume?.();
        if (token !== generation) return;
        encoder = createEncoder(context.createMediaStreamSource(stream));
        encoder.onComplete = (_encoder, blob) => {
          if (token !== generation || !['recording', 'encoding'].includes(state)) return;
          release();
          if (!blob?.size) {
            failure('A gravação ficou vazia. Grave novamente.');
            return;
          }
          file = new File([blob], 'audio.mp3', { type: 'audio/mpeg' });
          deliver();
        };
        encoder.onError = () => {
          if (token === generation) failure('Não foi possível processar o áudio. Grave novamente.');
        };
        encoder.setOptions({ timeLimit: 3600, encodeAfterRecord: true, mp3: { bitRate: 160 } });
        encoder.startRecording();
        started = performance.now();
        show('recording');
        timer = setInterval(tick, 250);
        tick();
        send.focus();
      } catch (error) {
        if (token !== generation) return;
        failure(
          error?.name === 'NotAllowedError'
            ? 'O microfone não foi autorizado. Permita o acesso no navegador e tente novamente.'
            : 'Não foi possível acessar o microfone. Confira se ele está conectado e disponível.',
        );
      }
    }
    trigger.addEventListener('click', start);
    send.addEventListener('click', () => {
      if (state === 'error') {
        start();
        return;
      }
      if (state !== 'recording') return;
      show('encoding');
      clearInterval(timer);
      tracks();
      try {
        timer = setTimeout(() => {
          if (state === 'encoding')
            failure('O processamento demorou mais que o esperado. Grave novamente.');
        }, 45000);
        encoder.finishRecording();
      } catch (_) {
        failure('Não foi possível concluir a gravação. Grave novamente.');
      }
    });
    cancel.addEventListener('click', () => {
      if (state === 'sending') return;
      generation++;
      try {
        encoder?.cancelRecording();
      } catch (_) {
        /* Pending permission or encoder. */
      }
      reset();
    });
    window.addEventListener('pagehide', () => {
      generation++;
      try {
        encoder?.cancelRecording();
      } catch (_) {
        /* Release below. */
      }
      release();
      lock(false);
    });
    show('idle');
    return {
      get state() {
        return state;
      },
    };
  }
  window.LMAudioRecorder = { attach };
})();
