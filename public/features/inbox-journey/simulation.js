(function () {
  'use strict';

  window.createJourneySimulation = function ({
    get,
    el,
    button,
    api,
    draft,
    editVersion,
    describe,
  }) {
    const version = get('simulation-version');
    const scenario = get('simulation-scenario');
    const composer = get('simulate');
    const answer = get('simulation-answer');
    const send = composer.querySelector('[type="submit"]');
    const reset = get('simulation-reset');
    const status = get('simulation-status');
    const list = get('simulation-turns');
    const options = get('simulation-options');
    const outcome = get('simulation-result');
    const viewport = get('simulation-scroll');
    let source, started;
    let answers = [];
    let turns = [];
    let waiting = false;
    let pending = false;

    function sync() {
      version.disabled = scenario.disabled = reset.disabled = pending;
      answer.disabled = !waiting;
      answer.readOnly = pending;
      send.disabled = pending || !waiting || !answer.value.trim();
      for (const choice of options.children) choice.disabled = pending || !waiting;
    }

    function render(result) {
      const next = result.turns;
      const extendsLog = turns.every(
        (item, index) => item.role === next[index]?.role && item.text === next[index]?.text,
      );
      if (!extendsLog) list.replaceChildren();
      for (const { role, text } of next.slice(extendsLog ? turns.length : 0)) {
        const bubble = el('li');
        bubble.dataset.speaker = role;
        bubble.append(el('span', role === 'bot' ? 'Bot' : 'Paciente'), el('p', text));
        list.append(bubble);
      }
      turns = next;
      waiting = result.status === 'waiting' && answers.length < 20;
      options.replaceChildren(
        ...result.quickReplies.map(({ label, answer: key }) => button(label, () => respond(key))),
      );
      options.hidden = !waiting || !options.childElementCount;
      outcome.hidden = result.status === 'waiting';
      outcome.textContent = outcome.hidden ? '' : describe(result);
      status.textContent =
        waiting || !outcome.hidden ? '' : 'Limite de respostas atingido. Reinicie a conversa.';
      viewport.scrollTop = viewport.scrollHeight;
    }

    async function request(nextAnswers) {
      pending = true;
      status.textContent = 'Processando resposta…';
      sync();
      try {
        const result = await api('/simulate', { ...source, answers: nextAnswers });
        answers = nextAnswers;
        render(result);
        return true;
      } catch (error) {
        status.textContent = error.message;
        return false;
      } finally {
        pending = false;
        sync();
      }
    }

    async function restart(message) {
      if (pending) return;
      started = editVersion();
      const selected = version.value ? Number(version.value) : null;
      source = {
        version: selected,
        scenario: scenario.value,
        ...(selected === null && { draft: structuredClone(draft()) }),
      };
      answers = [];
      turns = [];
      waiting = false;
      answer.value = '';
      list.replaceChildren();
      outcome.hidden = options.hidden = true;
      if ((await request([])) && waiting && message) status.textContent = message;
    }

    async function respond(value) {
      if (!value || !waiting || pending) return;
      const original = answer.value;
      if (await request([...answers, value])) answer.value = '';
      else answer.value = original;
      sync();
      if (waiting) answer.focus({ preventScroll: true });
      else reset.focus({ preventScroll: true });
    }

    for (const control of [version, scenario])
      control.addEventListener(
        'change',
        () => void restart('Modelo ou cenário alterado. Nova conversa iniciada.'),
      );
    reset.addEventListener('click', () => void restart('Nova conversa iniciada.'));
    answer.addEventListener('input', sync);
    answer.addEventListener('keydown', (event) => {
      if (event.key !== 'Enter' || event.shiftKey || event.isComposing) return;
      event.preventDefault();
      void respond(answer.value.trim());
    });
    composer.addEventListener('submit', (event) => {
      event.preventDefault();
      void respond(answer.value.trim());
    });
    sync();
    return {
      open() {
        if (started === undefined || (!version.value && started !== editVersion()))
          void restart(started === undefined ? '' : 'O rascunho mudou. Nova conversa iniciada.');
      },
    };
  };
})();
