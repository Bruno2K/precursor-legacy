(function () {
  'use strict';
  function mount(root, selector = '[role="tab"]') {
    const tabs = [...root.querySelectorAll(selector)];
    tabs.forEach((tab) => tab.closest('[role=tablist]')?.classList.add('lm-tabs'));
    const activate = (tab) => {
      for (const item of tabs) {
        const on = item === tab;
        item.setAttribute('aria-selected', String(on));
        item.tabIndex = on ? 0 : -1;
        const panel = document.getElementById(item.getAttribute('aria-controls'));
        if (panel) panel.hidden = !on;
      }
      root.dispatchEvent(
        new CustomEvent('lm:tabchange', {
          bubbles: true,
          detail: { panel: tab.getAttribute('aria-controls') },
        }),
      );
      window.LMTables?.refresh();
    };
    tabs.forEach((tab, index) => {
      tab.addEventListener('click', () => activate(tab));
      tab.addEventListener('keydown', (e) => {
        if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(e.key)) return;
        e.preventDefault();
        const n =
          e.key === 'Home'
            ? 0
            : e.key === 'End'
              ? tabs.length - 1
              : (index + (e.key === 'ArrowRight' ? 1 : -1) + tabs.length) % tabs.length;
        activate(tabs[n]);
        tabs[n].focus();
      });
    });
  }
  window.LMTabs = { mount };
})();
