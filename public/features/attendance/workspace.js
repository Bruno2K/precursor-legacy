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
      if (returnFocus === settings && innerWidth <= 767) navigation?.focus();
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
      if (name === 'op-settings-open' && innerWidth <= 767) window.LMSidebar?.open();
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
        !event.target.closest('.lm-sidebar')
      )
        closePanels();
    });
    settings?.addEventListener('click', () => togglePanel('op-settings-open', settings));
    document.querySelector('[data-settings-close]')?.addEventListener('click', closePanels);
    details?.addEventListener('click', () => togglePanel('op-details-open', details));
    document.querySelector('[data-details-close]')?.addEventListener('click', closePanels);
    scrim?.addEventListener('click', closePanels);
    document.addEventListener('keydown', (event) => {
      if (event.key === 'Escape') closePanels();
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
    if (window.LMRuntime?.localTestMode && document.querySelector('.op-inbox')) {
      const preview = document.createElement('a');
      preview.className = 'op-simulation-link';
      preview.href = '/local-preview/conversation/';
      preview.textContent = 'Testar balões · conversa simulada';
      document.querySelector('.op-inbox-heading')?.after(preview);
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
    const tabs = Array.from(document.querySelectorAll('[data-inbox-tab]'));
    const panes = Array.from(document.querySelectorAll('[data-inbox-pane]'));
    const task = document.getElementById('op-inbox-requests');
    const guide = document.getElementById('op-inbox-request-guide');
    const listTabs = task && document.querySelector('.op-inbox-tabs');
    let requestMode = false;
    let selectedList = 'active';
    function renderLists() {
      const searching = !!input?.value.trim();
      panes.forEach((pane) => {
        pane.hidden = requestMode
          ? pane.dataset.inboxPane !== 'active'
          : !searching && pane.dataset.inboxPane !== selectedList;
      });
      tabs.forEach((tab) => {
        const selected = tab.dataset.inboxTab === selectedList;
        tab.setAttribute('aria-selected', String(selected));
        tab.tabIndex = selected ? 0 : -1;
      });
      document.querySelectorAll('[data-count]').forEach((label) => {
        label.textContent =
          document.getElementById(label.dataset.count)?.querySelectorAll('.user-list-item')
            .length || 0;
      });
    }
    tabs.forEach((tab, index) => {
      tab.addEventListener('click', () => {
        selectedList = tab.dataset.inboxTab;
        renderLists();
      });
      tab.addEventListener('keydown', (event) => {
        let next;
        if (event.key === 'ArrowRight') next = (index + 1) % tabs.length;
        if (event.key === 'ArrowLeft') next = (index + tabs.length - 1) % tabs.length;
        if (event.key === 'Home') next = 0;
        if (event.key === 'End') next = tabs.length - 1;
        if (next !== undefined) {
          event.preventDefault();
          tabs[next].click();
          tabs[next].focus();
        }
      });
    });
    renderLists();
    function filterContacts() {
      const term = (input?.value || '').trim().toLocaleLowerCase('pt-BR');
      let visible = 0;
      inbox?.querySelectorAll('.user-list-item').forEach((card) => {
        card.hidden = !card.textContent.toLocaleLowerCase('pt-BR').includes(term);
        if (!card.hidden && (!requestMode || card.closest('[data-inbox-pane="active"]'))) visible++;
      });
      renderLists();
      const empty = document.querySelector('.op-no-matches');
      if (empty) {
        empty.hidden = (!term && !requestMode) || visible > 0;
        const message = requestMode
          ? 'Nenhuma conversa disponível na sua carteira com esse filtro.'
          : 'Nenhuma conversa corresponde à busca.';
        if (empty.textContent !== message) empty.textContent = message;
      }
    }
    input?.addEventListener('input', filterContacts);
    if (inbox)
      new MutationObserver(filterContacts).observe(inbox, {
        childList: true,
        subtree: true,
        characterData: true,
      });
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
          enterFromRequests = false;
          body.classList.add('op-conversation-view');
          openBooking(active, context);
        },
      });
    }
    booking?.addEventListener('click', () => openBooking(selectedConversation()));
    function showRequestMode(next) {
      requestMode = next;
      task.setAttribute('aria-pressed', String(next));
      task.textContent = next ? 'Voltar à caixa de entrada' : 'Tratar solicitações';
      guide.hidden = !next;
      listTabs.hidden = next;
      filterContacts();
    }
    task?.addEventListener('click', () => showRequestMode(!requestMode));
    requests?.addEventListener('click', () => openRequests(selectedConversation(), requests));
    let previousMobile,
      enterFromRequests = false;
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
        : 'Escolha um contato na caixa de entrada';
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
      if (mobile && mobile !== previousMobile && !requestMode && !enterFromRequests)
        body.classList.add('op-conversation-view');
      if (!mobile) body.classList.remove('op-conversation-view');
      previousMobile = mobile;
    }
    new MutationObserver(synchronizeSelection).observe(chat, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ['class', 'data-session-id'],
    });
    // Clicking the already selected card must also reopen its mobile conversation.
    inbox?.addEventListener('click', (event) => {
      const card = event.target.closest('.user-list-item');
      if (!card) return;
      clearRequestedSession();
      if (card.dataset.openChat) openChat(card.id);
      const conversation = selectedConversation();
      const session = conversation?.dataset.sessionId;
      if (session) {
        const route = new URL(location.href);
        route.hash = new URLSearchParams({ focusSession: session });
        history.replaceState(history.state, '', route);
      }
      if (requestMode) {
        enterFromRequests = true;
        showRequestMode(false);
        body.classList.remove('op-conversation-view');
        openRequests(conversation, task);
      } else {
        enterFromRequests = false;
        body.classList.add('op-conversation-view');
      }
    });
    document.querySelector('[data-inbox-back]')?.addEventListener('click', () => {
      body.classList.remove('op-conversation-view');
      const route = new URL(location.href);
      route.hash = '';
      history.replaceState(history.state, '', route);
      input?.focus();
    });
    window.addEventListener('hashchange', readRequestedSession);
    readRequestedSession();
    synchronizeSelection();
  }
  window.LMAttendanceWorkspace = Object.freeze({ mount });
})();
