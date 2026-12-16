(function () {
  'use strict';
  function mount({ socket, state }) {
    if (sessionStorage.getItem('perfil') !== '3') return;
    const get = (part) => document.getElementById('team-work-' + part);
    const panel = get('panel');
    const filter = get('filter');
    const list = get('list');
    const queueStatus = get('status');
    const dialog = get('dialog');
    const trigger = get('open');
    const select = get('destination');
    const submit = get('confirm');
    const check = get('check');
    const close = get('close');
    const feedback = get('feedback');
    const alternativeButton = get('alternative');
    const absence = get('absence');
    const wait = window.LMWorkWait;
    const pendingKey = 'lm:team-handoff:' + sessionStorage.getItem('fkid');
    let pending;
    let context;
    let reading = 0;
    let taking = false;
    let working = false;
    let absent = false;
    let savingAbsence = false;
    let alternative;
    let permissions = { setAbsence: true, previewHandoff: true, handoff: true, receipt: true };
    let canClaim = true;
    let generation = 0;
    let suspendedReceipt;

    function request(path = '', body) {
      return fetch('/api/team-work' + path, {
        signal: AbortSignal.timeout(8000),
        ...(body && {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
        }),
      }).then(async (response) => {
        const data = await response.json();
        if (!response.ok)
          throw Object.assign(new Error(data.message || 'Atualize e tente novamente.'), {
            status: response.status,
            alternative: data.alternative,
          });
        return data;
      });
    }

    function remember(attempt) {
      pending = attempt;
      get('resume').hidden = !attempt;
      try {
        if (attempt) sessionStorage.setItem(pendingKey, JSON.stringify(attempt));
        else sessionStorage.removeItem(pendingKey);
      } catch {
        // The current tab can still retry with the same operation identifier.
      }
    }

    function draw(entries) {
      const open = new Set(
        [...list.querySelectorAll('details[open]')].map((item) => item.dataset.entry),
      );
      const focused = document.activeElement?.closest('[data-entry]')?.dataset.entry;
      const wasButton = document.activeElement?.tagName === 'BUTTON';
      list.replaceChildren();
      for (const entry of entries) {
        const item = document.createElement('details');
        item.dataset.entry = entry.id || entry.key;
        item.open = open.has(item.dataset.entry);
        const summary = document.createElement('summary');
        summary.textContent = [entry.name || 'Contato', entry.protocol].filter(Boolean).join(' · ');
        const action = document.createElement('button');
        action.type = 'button';
        action.className = 'op-button op-primary';
        action.textContent = 'Assumir atendimento';
        action.disabled = absent || !canClaim;
        item.append(summary);
        if (entry.entered) {
          const metadata = document.createElement('p');
          const reason = wait.reason[entry.reason];
          metadata.append(
            'Destino original: ' + entry.originalTeam + (reason ? ' · ' + reason : ''),
            document.createElement('br'),
            'Espera desde a chegada: ',
            wait.clock(entry.entered),
          );
          item.append(metadata);
        }
        action.addEventListener('click', () => take(entry, action));
        item.append(action);
        list.append(item);
        if (item.dataset.entry === focused)
          (wasButton ? action : summary).focus({ preventScroll: true });
      }
      if (focused && !list.contains(document.activeElement)) filter.focus({ preventScroll: true });
      if (!entries.length) {
        const empty = document.createElement('p');
        empty.textContent = 'Nenhuma entrada disponível nesta fila.';
        list.append(empty);
      }
    }

    function watchTeam() {
      if (socket.connected) socket.emit('team-work-watch', { teamId: filter.value || null });
    }

    async function refresh(message, team = filter.value) {
      const requestId = ++reading;
      try {
        const data = await request(team ? '?team=' + encodeURIComponent(team) : '');
        if (requestId !== reading) return;
        const options = [new Option('Fila de entrada', '')];
        for (const { name, id } of data.teams) options.push(new Option(name, id));
        filter.replaceChildren(...options);
        filter.value = team;
        absent = data.absent;
        permissions = data.permissions ?? permissions;
        canClaim = data.canClaim ?? true;
        absence.disabled = savingAbsence || !permissions.setAbsence;
        trigger.hidden = !permissions.previewHandoff;
        if (suspendedReceipt) {
          if (permissions.receipt && permissions.handoff) remember(suspendedReceipt);
          suspendedReceipt = undefined;
        } else if (!permissions.receipt || !permissions.handoff) remember(null);
        if (!team && permissions.intake === false && data.teams.length) {
          filter.value = data.teams[0].id;
          watchTeam();
          await refresh(message);
          return;
        }
        absence.textContent = absent ? 'Encerrar ausência' : 'Marcar ausência';
        get('availability').textContent = absent
          ? 'Em ausência. Seus atendimentos ativos continuam com você.'
          : '';
        draw(data.entries);
        if (message !== undefined) queueStatus.textContent = message;
      } catch (error) {
        if (requestId !== reading) return;
        list.replaceChildren();
        if (team && error.status === 403) {
          filter.value = '';
          watchTeam();
          await refresh(error.message);
        } else queueStatus.textContent = 'Não foi possível carregar a fila. Use Atualizar fila.';
      }
    }

    async function take(entry, button) {
      if (taking || !canClaim) return;
      const epoch = generation;
      taking = true;
      button.disabled = true;
      reading++;
      queueStatus.textContent = 'Confirmando titularidade…';
      try {
        await request('/claim', { ...entry, teamId: filter.value || null });
        if (epoch !== generation) return;
        socket.emit('bi-atendein', {});
        await refresh('Atendimento assumido. Abra a conversa em Meu trabalho.');
        filter.focus({ preventScroll: true });
      } catch (error) {
        if (epoch !== generation) return;
        const message = error.status
          ? error.message
          : 'Não foi possível confirmar. Confira suas conversas.';
        socket.emit('bi-atendein', {});
        await refresh(message);
        filter.focus({ preventScroll: true });
      } finally {
        button.disabled = false;
        taking = false;
      }
    }

    function updateDialog() {
      select.disabled = working || !!pending || !context;
      submit.disabled = !permissions.handoff || working || (!pending && !select.value);
      close.disabled = working;
      check.hidden = !pending;
      check.disabled = working;
      submit.hidden = !!alternative && !pending;
      alternativeButton.hidden = !alternative || !!pending;
      alternativeButton.disabled = working || !permissions.handoff;
      if (alternative)
        alternativeButton.textContent =
          alternative.kind === 'waiting'
            ? 'Confirmar Aguardando cobertura'
            : 'Confirmar ' + alternative.name;
      const uncovered = select.selectedOptions[0]?.dataset.covered === '0';
      submit.textContent = pending
        ? 'Repetir confirmação'
        : uncovered
          ? 'Ver alternativas'
          : 'Confirmar encaminhamento';
    }

    async function loadDestinations(session) {
      const epoch = generation;
      const previousTeam = select.value;
      context = null;
      updateDialog();
      select.replaceChildren(new Option('Selecione uma equipe', ''));
      const result = await request('/' + session + '/destinations');
      if (epoch !== generation) return false;
      for (const team of result.teams) {
        const option = new Option(team.name + (team.covered ? '' : ' · sem cobertura'), team.id);
        option.dataset.covered = team.covered;
        select.append(option);
      }
      if ([...select.options].some((option) => option.value === previousTeam && !option.disabled))
        select.value = previousTeam;
      context = { session, revision: result.revision };
      updateDialog();
      return result.teams.some(({ covered }) => covered);
    }

    function confirmed(result) {
      alternative = null;
      remember(null);
      context = null;
      select.replaceChildren(new Option('Encaminhamento confirmado', ''));
      feedback.textContent = result.waiting
        ? 'Encaminhamento confirmado. A entrada aguarda recuperação pelo gestor.'
        : 'Encaminhamento confirmado. A equipe de destino já pode assumir.';
      queueStatus.textContent = feedback.textContent;
      // Also resynchronize if the ownership event was missed while disconnected.
      socket.emit('bi-atendein', {});
      updateDialog();
    }

    async function verify() {
      if (!pending || working || !permissions.receipt) return;
      const epoch = generation;
      working = true;
      updateDialog();
      try {
        const result = await request('/handoffs/' + pending.operation);
        if (epoch !== generation) return;
        if (result.confirmed) {
          feedback.textContent =
            'Encaminhamento encontrado. Você pode repetir a confirmação com segurança.';
          socket.emit('bi-atendein', {});
        } else
          feedback.textContent = 'Ainda não há confirmação registrada. Repita com o mesmo destino.';
      } catch {
        if (epoch === generation)
          feedback.textContent = 'Não foi possível consultar. Tente novamente.';
      } finally {
        working = false;
        updateDialog();
      }
    }

    async function handoff(event, choice) {
      event.preventDefault();
      if (!permissions.handoff || working || (!pending && (!context || !select.value))) return;
      const epoch = generation;
      const attempt = pending || {
        ...context,
        teamId: select.value,
        operation: window.LMSecurity.id(),
        ...(choice && { choice }),
      };
      remember(attempt);
      window.LMComposer?.save();
      working = true;
      updateDialog();
      feedback.textContent = 'Confirmando encaminhamento…';
      try {
        const result = await request('/' + attempt.session + '/handoff', attempt);
        if (epoch === generation) confirmed(result);
      } catch (error) {
        if (epoch !== generation) return;
        if (error.status >= 400 && error.status < 500) {
          remember(null);
          feedback.textContent = error.message;
          alternative = error.alternative;
          if (alternative) {
            feedback.textContent +=
              alternative.kind === 'waiting'
                ? ' Sem contingência disponível. Confirme a espera para o gestor recuperar.'
                : ' Destino para confirmação: ' + alternative.name + '.';
          } else {
            try {
              await loadDestinations(attempt.session);
            } catch {
              context = null;
              socket.emit('bi-atendein', {});
            }
          }
        } else {
          feedback.textContent =
            'Resposta não recebida. Consulte o estado ou repita a confirmação.';
        }
      } finally {
        working = false;
        updateDialog();
      }
    }

    async function openHandoff(opener) {
      const session = document.getElementById('chat' + state.selectedMobile)?.dataset.sessionId;
      if ((!session && !pending) || !permissions.previewHandoff) return;
      const epoch = generation;
      dialog.showModal();
      dialog.addEventListener(
        'close',
        () => {
          if (!opener.disabled && !opener.closest('[hidden]')) opener.focus();
          else filter.focus();
        },
        { once: true },
      );
      if (pending) {
        select.replaceChildren(new Option('Destino da confirmação pendente', ''));
        feedback.textContent = 'Consulte ou repita a confirmação anterior.';
        updateDialog();
        check.focus();
        return;
      }
      alternative = null;
      working = true;
      feedback.textContent = 'Consultando cobertura…';
      try {
        const covered = await loadDestinations(session);
        if (epoch === generation)
          feedback.textContent = covered ? '' : 'Nenhuma equipe tem cobertura agora.';
      } catch (error) {
        if (epoch === generation) feedback.textContent = error.message;
      } finally {
        working = false;
        updateDialog();
        if (epoch === generation && dialog.open) (select.disabled ? close : select).focus();
      }
    }

    try {
      remember(JSON.parse(sessionStorage.getItem(pendingKey) || 'null'));
    } catch {
      remember(null);
    }
    panel.hidden = false;
    trigger.hidden = false;
    trigger.disabled = true;
    filter.addEventListener('change', () => {
      watchTeam();
      refresh('');
    });
    get('refresh').addEventListener('click', () => refresh(''));
    dialog.querySelector('form').addEventListener('submit', handoff);
    dialog.addEventListener('cancel', (event) => {
      if (working) event.preventDefault();
    });
    trigger.addEventListener('click', () => openHandoff(trigger));
    get('resume').addEventListener('click', (event) => openHandoff(event.currentTarget));
    select.addEventListener('change', () => {
      alternative = null;
      feedback.textContent = '';
      updateDialog();
    });
    alternativeButton.addEventListener('click', (event) => handoff(event, alternative));
    absence.addEventListener('click', async () => {
      if (savingAbsence || !permissions.setAbsence) return;
      savingAbsence = true;
      absence.disabled = true;
      try {
        const result = await request('/absence', { absent: !absent });
        await refresh(result.absent ? 'Ausência registrada.' : 'Ausência encerrada.');
      } catch (error) {
        queueStatus.textContent = error.message;
      } finally {
        savingAbsence = false;
        absence.disabled = !permissions.setAbsence;
      }
    });
    check.addEventListener('click', verify);
    close.addEventListener('click', () => dialog.close());
    const sync = () => {
      if (!taking && !document.hidden) refresh();
    };
    function invalidateAccess(reload) {
      const previousTeam = filter.value;
      generation++;
      reading++;
      list.replaceChildren();
      filter.replaceChildren(new Option('Fila de entrada', ''));
      const count = document.getElementById('fila');
      if (count) count.textContent = '0';
      canClaim = false;
      permissions = {};
      absence.disabled = true;
      trigger.hidden = true;
      if (pending) suspendedReceipt = pending;
      remember(null);
      context = null;
      alternative = null;
      select.replaceChildren();
      feedback.textContent = '';
      if (dialog.open) dialog.close();
      if (reload) {
        socket.emit('sentinel_clients_queue', {});
        refresh('Acesso atualizado.', previousTeam).then(watchTeam);
      }
    }
    socket.on('disconnect', () => invalidateAccess(false));
    socket.on('connect', () => invalidateAccess(true));
    socket.on('access-policy-changed', () => invalidateAccess(true));
    for (const event of ['team-intake-changed', 'team-work-changed', 'receive_queue'])
      socket.on(event, sync);
    window.addEventListener('focus', sync);
    setInterval(sync, 30000);
    refresh();
  }
  window.LMTeamWork = Object.freeze({ mount });
})();
