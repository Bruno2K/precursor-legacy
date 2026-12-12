/* Presentation state only. Business commands remain in the existing socket adapters. */
(function () {
  'use strict';
  function mount({ openChat = () => {} } = {}) {
    const body = document.body;
    const scrim = document.querySelector('.op-scrim');
    const navigation = document.querySelector('[data-nav-toggle]');
    const settings = document.querySelector('[data-settings-toggle]');
    const details = document.querySelector('[data-details-toggle]');
    let returnFocus;
    let requestedSession, focusTimer;
    function closePanels() {
      body.classList.remove('op-details-open', 'op-settings-open');
      window.LMSidebar?.close();
      settings?.setAttribute('aria-expanded', 'false');
      navigation?.setAttribute('aria-expanded', 'false');
      details?.setAttribute('aria-expanded', 'false');
      if (scrim) scrim.hidden = true;
      if (returnFocus === settings && settings?.closest('[hidden]'))
        (document.querySelector('.lm-account-trigger') || navigation)?.focus();
      else returnFocus?.focus();
    }
    function togglePanel(name, trigger) {
      const open = !body.classList.contains(name);
      closePanels();
      if (!open) return;
      returnFocus = trigger;
      body.classList.add(name);
      trigger.setAttribute('aria-expanded', 'true');
      if (scrim) scrim.hidden = name === 'op-settings-open';
      const panel = document.querySelector(
        name === 'op-settings-open'
          ? '.op-settings-panel'
          : name === 'op-nav-open'
            ? '#sidebar'
            : '#op-support',
      );
      panel?.querySelector('a,button')?.focus();
    }
    document.addEventListener('pointerdown', (event) => {
      if (
        body.classList.contains('op-settings-open') &&
        innerWidth > 700 &&
        !event.target.closest('.modal') &&
        !event.target.closest('.lm-sidebar, .lm-preferences-panel')
      )
        closePanels();
    });
    settings?.addEventListener('click', () => togglePanel('op-settings-open', settings));
    document.querySelector('[data-settings-close]')?.addEventListener('click', closePanels);
    details?.addEventListener('click', () => togglePanel('op-details-open', details));
    document.querySelector('[data-details-close]')?.addEventListener('click', closePanels);
    scrim?.addEventListener('click', closePanels);
    document.addEventListener('keydown', (event) => {
      if (
        event.key === 'Escape' &&
        (body.classList.contains('op-settings-open') || body.classList.contains('op-details-open'))
      )
        closePanels();
      if (event.key !== 'Tab' || scrim?.hidden !== false) return;
      const panel = document.querySelector(
        body.classList.contains('op-settings-open')
          ? '.op-settings-panel'
          : body.classList.contains('op-nav-open')
            ? '#sidebar'
            : '#op-support',
      );
      const controls = Array.from(panel.querySelectorAll('a,button,summary,input')).filter(
        (node) => node.getClientRects().length && !node.disabled,
      );
      const first = controls[0],
        last = controls.at(-1);
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last?.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first?.focus();
      }
    });
    if (window.LMRuntime?.localTestMode && document.querySelector('.work-queue-header')) {
      const preview = document.createElement('a');
      preview.className = 'op-simulation-link';
      preview.href = '/local-preview/conversation/';
      preview.textContent = 'Testar balões · conversa simulada';
      document.querySelector('.work-queue-tools')?.append(preview);
    }
    const queueCount = document.getElementById('fila'),
      queueAction = document.getElementById('filaButton');
    if (queueCount && queueAction) {
      const updateQueue = () => {
        const count = queueCount.textContent.trim() || '0';
        const label = 'Atender fila: ' + count + ' contato(s) aguardando';
        queueAction.setAttribute('aria-label', label);
        queueAction.title = label;
      };
      new MutationObserver(updateQueue).observe(queueCount, {
        childList: true,
        characterData: true,
        subtree: true,
      });
      updateQueue();
    }
    const input = document.getElementById('op-contact-search');
    const inbox = document.querySelector('.op-inbox-scroll');
    const queue = document.querySelector('.work-queue');
    const queueHeading = document.getElementById('work-heading');
    const workScroll = document.querySelector('.work-list-scroll');
    const conversationView = document.querySelector('.work-conversation');
    const conversationHeading = document.getElementById('userMobileSpan');
    let origin;

    function filterContacts() {
      const term = (input?.value || '').trim().toLocaleLowerCase('pt-BR');
      let visible = 0;
      inbox?.querySelectorAll('.work-list').forEach((group) => {
        const list = group.querySelector('.calls-list-group');
        const cards = Array.from(list.querySelectorAll('.user-list-item'));
        let matching = 0;
        for (const card of cards) {
          card.hidden = !card.textContent.toLocaleLowerCase('pt-BR').includes(term);
          if (!card.hidden) matching++;
        }
        group.hidden = !!term && !matching;
        group.querySelector('.work-list-empty').hidden = cards.length > 0;
        const count = group.querySelector('[data-count]');
        if (count && count.textContent !== String(cards.length)) count.textContent = cards.length;
        visible += matching;
      });
      const empty = document.getElementById('work-search-empty');
      if (empty) empty.hidden = !term || visible > 0;
    }
    input?.addEventListener('input', filterContacts);
    if (inbox)
      new MutationObserver(filterContacts).observe(inbox, {
        childList: true,
        subtree: true,
        characterData: true,
      });
    filterContacts();

    function presentConversation(card) {
      if (queue && !queue.hidden) {
        origin = { id: card?.id, scrollTop: workScroll?.scrollTop || 0 };
      }
      if (queue) queue.hidden = true;
      if (conversationView) conversationView.hidden = false;
      body.dataset.workView = 'conversation';
      body.classList.add('op-conversation-view');
      conversationHeading?.focus({ preventScroll: true });
    }

    function presentWork() {
      if (conversationView?.hidden !== false) return;
      if (conversationView) conversationView.hidden = true;
      if (queue) queue.hidden = false;
      body.dataset.workView = 'work';
      body.classList.remove('op-conversation-view');
      const row = origin?.id && document.getElementById(origin.id);
      if (row && !row.hidden) row.focus({ preventScroll: true });
      else queueHeading?.focus({ preventScroll: true });
      if (workScroll) workScroll.scrollTop = origin?.scrollTop || 0;
    }

    const chat = document.getElementById('chatPanel');
    if (!chat) return;
    const requests = document.getElementById('op-requests');
    const booking = document.getElementById('op-booking-trigger');
    let requestAfterSelection;
    const focusStatus = document.getElementById('op-focus-status');
    function clearRequestedSession() {
      requestedSession = null;
      window.clearTimeout(focusTimer);
      if (focusStatus) focusStatus.hidden = true;
    }
    function readRequestedSession() {
      clearRequestedSession();
      const route = new URLSearchParams(location.hash.slice(1));
      requestedSession = route.get('focusSession');
      requestAfterSelection = route.get('solicitacao');
      if (!requestedSession || !focusStatus) return;
      focusStatus.hidden = false;
      focusStatus.textContent = 'Localizando a conversa na sua carteira…';
      focusTimer = window.setTimeout(() => {
        requestedSession = null;
        focusStatus.textContent = 'A conversa do link não está disponível na sua carteira.';
      }, 8000);
      synchronizeSelection();
    }
    function selectedConversation() {
      return chat.querySelector('.chat-body-messages:not(.closedChat):not(#chatDefault)');
    }
    function activeContact(active) {
      const card = document.getElementById('list' + active.id.slice(4));
      return (
        card?.querySelector('[id^="userInfoName"]')?.textContent.trim() ||
        document.getElementById('userMobileSpan')?.textContent.trim()
      );
    }
    function openBooking(active, context = {}) {
      if (!active?.dataset.sessionId) return;
      window.LMConversationBooking?.open({
        ...context,
        sessionId: active.dataset.sessionId,
        contact: activeContact(active),
        messages: active,
        trigger: booking,
        onVerify: () => openRequests(active, requests),
      });
    }
    function openRequests(active, trigger, requestId) {
      if (!active?.dataset.sessionId) return;
      const mobile = active.id.slice(4);
      window.LMStaffRequests.open({
        sessionId: active.dataset.sessionId,
        mobile,
        contact: activeContact(active),
        protocol: document.getElementById('protocol' + mobile)?.textContent.trim(),
        trigger,
        requestId,
        onBooking: (context) => {
          openBooking(active, context);
        },
      });
    }
    booking?.addEventListener('click', () => openBooking(selectedConversation()));
    requests?.addEventListener('click', () => openRequests(selectedConversation(), requests));
    function synchronizeSelection() {
      if (requestedSession) {
        const requested = Array.from(chat.querySelectorAll('[data-session-id]')).find(
          (entry) => entry.dataset.sessionId === requestedSession,
        );
        const card = requested && document.getElementById('list' + requested.id.slice(4));
        if (card?.dataset.openChat) {
          const request = requestAfterSelection;
          requestAfterSelection = null;
          clearRequestedSession();
          card.click();
          if (request) openRequests(requested, requests, request);
        }
      }
      const active = chat.querySelector('.chat-body-messages:not(.closedChat):not(#chatDefault)');
      const mobile = active?.id.slice(4) || '';
      if (requests) requests.disabled = !active?.dataset.sessionId;
      if (booking) booking.disabled = !active?.dataset.sessionId;
      window.LMConversationBooking?.retain(active?.dataset.sessionId);
      body.classList.toggle('op-has-conversation', !!mobile);
      const card = mobile ? document.getElementById('list' + mobile) : null;
      const name = card?.querySelector('[id^="userInfoName"]')?.textContent.trim() || mobile;
      document.getElementById('op-contact-name').textContent = name || 'Nenhum contato selecionado';
      document.getElementById('op-contact-phone').textContent = mobile
        ? '+' + mobile
        : 'Selecione uma conversa para ver os dados.';
      document.getElementById('op-contact-protocol').textContent =
        card?.querySelector('[id^="protocol"]')?.textContent.trim() || '—';
      document.getElementById('op-conversation-caption').textContent = mobile
        ? '+' + mobile + ' · WhatsApp'
        : 'Escolha uma conversa em Meu trabalho';
      [
        'messageInputBox',
        'attachMediaButton',
        'buttonSendAudio',
        'sendMessageButton',
        'historyButton',
        'buttonTransfer',
        'buttonSignUp',
      ].forEach((id) => {
        document.getElementById(id).disabled = !mobile;
      });
      inbox
        ?.querySelectorAll('.user-list-item')
        .forEach((node) => node.setAttribute('aria-pressed', String(node === card)));
      if (!mobile) presentWork();
    }
    new MutationObserver(synchronizeSelection).observe(chat, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ['class', 'data-session-id'],
    });
    // A row is the entry point to the same conversation on every viewport.
    inbox?.addEventListener('click', (event) => {
      const card = event.target.closest('.user-list-item');
      if (!card) return;
      clearRequestedSession();
      if (card.dataset.openChat) openChat(card.id);
      const conversation = selectedConversation();
      const session = conversation?.dataset.sessionId;
      if (!conversation || conversation.id !== 'chat' + card.id.slice(4)) return;
      if (session) {
        const route = new URL(location.href);
        route.hash = new URLSearchParams({ focusSession: session });
        history.replaceState(history.state, '', route);
      }
      presentConversation(card);
    });
    document.querySelector('[data-inbox-back]')?.addEventListener('click', () => {
      const route = new URL(location.href);
      route.hash = '';
      history.replaceState(history.state, '', route);
      presentWork();
    });
    window.addEventListener('hashchange', readRequestedSession);
    readRequestedSession();
    synchronizeSelection();
  }
  window.LMAttendanceWorkspace = Object.freeze({ mount });
})();
