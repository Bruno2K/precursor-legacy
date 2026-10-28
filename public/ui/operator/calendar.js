(function () {
  'use strict';
  if (!window.flatpickr) return;
  for (const input of document.querySelectorAll('.op-history input[type="date"]')) {
    const text = input.labels?.[0]?.textContent.trim() || 'Data';
    const picker = window.flatpickr(input, {
      locale: window.flatpickr.l10ns.pt,
      position(instance) {
        const panel = instance.calendarContainer,
          anchor = instance.altInput.getBoundingClientRect();
        panel.style.position = 'fixed';
        panel.style.maxHeight = 'calc(100dvh - 24px)';
        panel.style.overflowY = 'auto';
        const height = panel.offsetHeight,
          width = panel.offsetWidth;
        let top = anchor.bottom + 6;
        if (top + height > innerHeight - 12)
          top =
            anchor.top - height - 6 >= 12
              ? anchor.top - height - 6
              : Math.max(12, innerHeight - height - 12);
        panel.style.top = top + 'px';
        panel.style.left = Math.max(12, Math.min(anchor.left, innerWidth - width - 12)) + 'px';
        panel.style.right = 'auto';
      },
      onDayCreate(_, __, instance, day) {
        day.setAttribute('role', 'button');
      },
      dateFormat: 'Y-m-d',
      altInput: true,
      altFormat: 'd/m/Y',
      disableMobile: true,
      allowInput: false,
      ariaDateFormat: 'j F Y',
      onReady(_, __, instance) {
        const visible = instance.altInput;
        visible.id = input.id + '-display';
        visible.setAttribute('aria-label', text);
        visible.setAttribute('aria-haspopup', 'dialog');
        visible.setAttribute('aria-expanded', 'false');
        visible.placeholder = 'Selecionar data';
        if (input.hasAttribute('aria-describedby'))
          visible.setAttribute('aria-describedby', input.getAttribute('aria-describedby'));
        instance.calendarContainer.classList.add('lm-calendar');
        instance.calendarContainer.setAttribute('role', 'dialog');
        instance.calendarContainer.setAttribute('aria-label', 'Selecionar ' + text.toLowerCase());
        for (const [selector, label] of [
          ['.flatpickr-prev-month', 'Mês anterior'],
          ['.flatpickr-next-month', 'Próximo mês'],
        ]) {
          const nav = instance.calendarContainer.querySelector(selector);
          nav.setAttribute('role', 'button');
          nav.tabIndex = 0;
          nav.setAttribute('aria-label', label);
          nav.addEventListener('keydown', (event) => {
            if (event.key === 'Enter' || event.key === ' ') {
              event.preventDefault();
              nav.click();
            }
          });
        }
        instance.calendarContainer
          .querySelector('.flatpickr-monthDropdown-months')
          ?.setAttribute('aria-label', 'Mês');
        instance.calendarContainer.querySelector('.cur-year')?.setAttribute('aria-label', 'Ano');
        const footer = document.createElement('div');
        footer.className = 'lm-calendar-footer';
        for (const [label, action] of [
          ['Hoje', () => instance.setDate(new Date(), true)],
          ['Limpar', () => instance.clear()],
        ]) {
          const button = document.createElement('button');
          button.type = 'button';
          button.textContent = label;
          button.addEventListener('click', () => {
            action();
            visible.focus();
            instance.close();
          });
          footer.append(button);
        }
        instance.calendarContainer.append(footer);
      },
      onOpen(_, __, instance) {
        instance.altInput.setAttribute('aria-expanded', 'true');
      },
      onClose(_, __, instance) {
        instance.altInput.setAttribute('aria-expanded', 'false');
      },
    });
    document.addEventListener(
      'scroll',
      (event) => {
        if (picker.isOpen && !picker.calendarContainer.contains(event.target)) picker.close();
      },
      true,
    );
    input.addEventListener('change', () => {
      if (!input.value) picker.clear(false);
    });
  }
})();
