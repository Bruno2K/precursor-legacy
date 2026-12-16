/* Presentation state only. Business commands remain in the existing socket adapters. */
(function () {
  'use strict';
  function mount({ openChat = () => {} } = {}) {
    const body = document.body;
    const scrim = document.querySelector('.op-scrim');
    const navigation = document.querySelector('[data-nav-toggle]');
    const settings = document.querySelector('[data-settings-toggle]');
    const details = document.querySelector('[data-details-toggle]');
    const wide = window.matchMedia?.('(min-width: 1180px)');
    const split = window.matchMedia?.('(min-width: 920px)');
    let folded = false;
    let returnFocus;
    let requestedSession, focusTimer;
    function closePanels() {
      body.classList.remove('op-details-open', 'op-settings-open');
      window.LMSidebar?.close();
      settings?.setAttribute('aria-expanded', 'false');
      navigation?.setAttribute('aria-expanded', 'false');
      details?.setAttribute('aria-expanded', String(body.classList.contains('work-pinned')));
      if (scrim) scrim.hidden = true;
      updatePreview();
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
    details?.addEventListener('click', () => {
      if (wide?.matches) {
        folded = !folded;
        layout();
        if (!folded) document.querySelector('[data-details-close]')?.focus();
      } else {
        togglePanel('op-details-open', details);
        updatePreview();
      }
    });
    document.querySelector('[data-details-close]')?.addEventListener('click', () => {
      if (!wide?.matches) return closePanels();
      folded = true;
      layout();
      details.focus();
    });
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

    const pager = document.querySelector('.work-pages');
    const pagerLabel = document.getElementById('work-pages-label');
    const previous = pager?.querySelector('[data-work-page="-1"]');
    const next = pager?.querySelector('[data-work-page="1"]');
    const empty = document.getElementById('work-search-empty');
    let pages = [];
    let pageIndex = 0;
    let currentTerm = '';
    let refreshFrame = 0;

    function filterContacts(anchorId = '') {
      if (!inbox) return;
      const term = (input?.value || '').trim().toLocaleLowerCase('pt-BR');
      const groups = Array.from(inbox.querySelectorAll('.work-list'));
      const selected = document.activeElement?.closest('.user-list-item');
      const anchor =
        term === currentTerm
          ? anchorId || (inbox.contains(selected) && selected.id) || pages[pageIndex]?.[0]?.card.id
          : null;
      currentTerm = term;

      const viewport = window.visualViewport;
      const bottom = viewport ? viewport.height + viewport.offsetTop : innerHeight;
      const available = bottom - (inbox.getBoundingClientRect().top + (workScroll?.scrollTop || 0));
      const rem = Number.parseFloat(getComputedStyle(document.documentElement).fontSize) || 16;
      const pagerCost = rem * 3 + 20;
      const rowCost = rem * 4;
      const headingCost = rem * 1.75;
      const budget = Math.max(rowCost + headingCost, available - pagerCost);
      let cost = 0;
      let current = [];
      let lastGroup;
      let total = 0;
      pages = [];
      for (const group of groups) {
        const cards = Array.from(group.querySelectorAll('.user-list-item'));
        const count = group.querySelector('[data-count]');
        if (count && count.textContent !== String(cards.length)) count.textContent = cards.length;
        for (const card of cards) {
          if (!card.textContent.toLocaleLowerCase('pt-BR').includes(term)) continue;
          if (current.length && cost + rowCost + (lastGroup === group ? 0 : headingCost) > budget) {
            pages.push(current);
            current = [];
            lastGroup = null;
            cost = 0;
          }
          current.push({ card, group, ordinal: ++total });
          cost += rowCost + (lastGroup === group ? 0 : headingCost);
          lastGroup = group;
        }
      }
      if (current.length) pages.push(current);
      const anchoredPage = anchor
        ? pages.findIndex((page) => page.some(({ card }) => card.id === anchor))
        : -1;
      pageIndex =
        anchoredPage >= 0
          ? anchoredPage
          : anchor
            ? Math.min(pageIndex, Math.max(0, pages.length - 1))
            : 0;
      showCurrentPage(total);
      if (empty) {
        empty.hidden = total > 0;
        const message = term
          ? 'Nenhuma conversa corresponde à busca.'
          : 'Você não tem conversas atribuídas agora.';
        if (empty.textContent !== message) empty.textContent = message;
      }
    }
    function showCurrentPage(total = pages.at(-1)?.at(-1)?.ordinal || 0) {
      const page = pages[pageIndex] || [];
      const cards = new Set(page.map((item) => item.card));
      const groups = new Set(page.map((item) => item.group));
      for (const group of inbox.querySelectorAll('.work-list')) {
        group.hidden = !groups.has(group);
        for (const card of group.querySelectorAll('.user-list-item'))
          card.hidden = !cards.has(card);
      }
      if (!pager) return;
      pager.hidden = pages.length < 2;
      previous.setAttribute('aria-disabled', String(pageIndex <= 0));
      next.setAttribute('aria-disabled', String(pageIndex >= pages.length - 1));
      const label = page.length ? page[0].ordinal + '–' + page.at(-1).ordinal + ' de ' + total : '';
      if (pagerLabel.textContent !== label) pagerLabel.textContent = label;
    }
    function queueRefresh() {
      if (refreshFrame || queue?.hidden) return;
      if (!window.requestAnimationFrame) return filterContacts();
      refreshFrame = window.requestAnimationFrame(() => {
        refreshFrame = 0;
        filterContacts();
      });
    }
    input?.addEventListener('input', () => filterContacts());
    pager?.addEventListener('click', (event) => {
      const control = event.target.closest('[data-work-page]');
      if (!control || control.getAttribute('aria-disabled') === 'true') return;
      pageIndex += Number(control.dataset.workPage);
      showCurrentPage();
    });
    if (inbox) {
      new MutationObserver(queueRefresh).observe(inbox, {
        childList: true,
        subtree: true,
        characterData: true,
      });
      window.addEventListener('resize', queueRefresh);
      window.visualViewport?.addEventListener('resize', queueRefresh);
      if ('ResizeObserver' in window) {
        const observer = new ResizeObserver(queueRefresh);
        for (const region of document.querySelectorAll(
          '.work-queue-header, .work-intake, .work-queue-tools',
        ))
          observer.observe(region);
      }
    }
    filterContacts();

    function layout() {
      const reading = body.dataset.workView === 'conversation';
      if (queue) queue.hidden = reading && !split?.matches;
      const pinned = Boolean(reading && wide?.matches && !folded);
      body.classList.toggle('work-pinned', pinned);
      details?.setAttribute(
        'aria-expanded',
        String(pinned || body.classList.contains('op-details-open')),
      );
      updatePreview();
      queueRefresh();
    }
    function resizeDesk() {
      if (body.classList.contains('op-details-open')) closePanels();
      layout();
    }
    wide?.addEventListener?.('change', resizeDesk);
    split?.addEventListener?.('change', resizeDesk);

    function presentConversation(card) {
      if (queue && !queue.hidden) {
        origin = { id: card?.id, scrollTop: workScroll?.scrollTop || 0 };
      }

      if (conversationView) conversationView.hidden = false;
      body.dataset.workView = 'conversation';
      body.classList.add('op-conversation-view');
      layout();
      const panel = selectedConversation();
      if (panel) panel.scrollTop = panel.scrollHeight;
      window.LMComposer?.resize?.();
      conversationHeading?.focus({ preventScroll: true });
    }

    function presentWork() {
      if (conversationView?.hidden !== false) return;
      if (conversationView) conversationView.hidden = true;
      if (queue) queue.hidden = false;
      body.dataset.workView = 'work';
      body.classList.remove('op-conversation-view');
      if (body.classList.contains('op-details-open')) closePanels();
      layout();
      const row = origin?.id && document.getElementById(origin.id);
      if (row) filterContacts(row.id);
      if (row && !row.hidden) row.focus({ preventScroll: true });
      else queueHeading?.focus({ preventScroll: true });
      if (workScroll) workScroll.scrollTop = origin?.scrollTop || 0;
    }

    const chat = document.getElementById('chatPanel');
    if (!chat) return;
    const unread = document.getElementById('work-unread');
    let unreadPanel;
    function clearUnread() {
      if (unread) unread.hidden = true;
      unreadPanel = null;
    }
    chat.addEventListener('lm-new-message', (event) => {
      if (!unread || event.target !== selectedConversation()) return;
      unreadPanel = event.target;
      unread.hidden = false;
    });
    chat.addEventListener(
      'scroll',
      (event) => {
        const panel = event.target;
        if (
          panel === unreadPanel &&
          panel.scrollHeight - panel.scrollTop - panel.clientHeight <= 48
        )
          clearUnread();
      },
      true,
    );
    unread?.addEventListener('click', () => {
      if (unreadPanel && unreadPanel === selectedConversation())
        unreadPanel.scrollTop = unreadPanel.scrollHeight;
      clearUnread();
      document.getElementById('messageInputBox')?.focus();
    });
    const requests = document.getElementById('op-requests');
    const booking = document.getElementById('op-booking-trigger');
    const summary = document.getElementById('work-request-summary');
    const check = document.getElementById('work-request-open');
    let previewSession, previewController, previewId;
    async function updatePreview(force = false) {
      if (!summary || !window.LMStaffRequests?.preview) return;
      const visible =
        body.classList.contains('work-pinned') || body.classList.contains('op-details-open');
      const session = visible ? selectedConversation()?.dataset.sessionId : null;
      if (!force && session === previewSession) return;
      previewController?.abort();
      previewSession = session;
      previewId = null;
      check.disabled = !session;
      check.textContent = 'Ver solicitações';
      summary.textContent = session ? 'Consultando pedidos…' : 'Selecione uma conversa.';
      if (!session) return;
      previewController = new AbortController();
      const { signal } = previewController;
      try {
        const result = await window.LMStaffRequests.preview(session, signal);
        if (signal.aborted) return;
        summary.textContent = result.text;
        previewId = result.id;
        if (previewId) check.textContent = 'Abrir pedido';
      } catch {
        if (!signal.aborted)
          summary.textContent = 'Resumo indisponível. Consulte a lista de pedidos.';
      }
    }
    document.addEventListener('lm-requests-closed', () => updatePreview(true));
    check?.addEventListener('click', () => {
      const active = selectedConversation();
      if (active?.dataset.sessionId === previewSession) openRequests(active, check, previewId);
    });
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
        'team-work-open',
        'buttonSignUp',
      ].forEach((id) => {
        document.getElementById(id).disabled = !mobile;
      });
      inbox
        ?.querySelectorAll('.user-list-item')
        .forEach((node) => node.setAttribute('aria-pressed', String(node === card)));
      if (unreadPanel && unreadPanel !== active) clearUnread();
      if (!mobile) presentWork();
      updatePreview();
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
      document.querySelector('.conversation-more')?.removeAttribute('open');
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
