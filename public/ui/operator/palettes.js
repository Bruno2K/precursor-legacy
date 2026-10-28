(function () {
  'use strict';
  const palettes = [
    { id: 'THM-1', name: 'Lavanda', light: ['#eee7f6', '#35224e'], dark: ['#3e3155', '#f2eafa'] },
    { id: 'THM-2', name: 'Oliva', light: ['#eaf0df', '#2d3f20'], dark: ['#34452b', '#e9f2e0'] },
    { id: 'THM-3', name: 'Terracota', light: ['#f7e9e3', '#503126'], dark: ['#533a31', '#fff0e8'] },
    { id: 'THM-4', name: 'Azul', light: ['#e4eefb', '#203d64'], dark: ['#294566', '#e7f0ff'] },
    { id: 'THM-5', name: 'Rosé', light: ['#f7e6ee', '#54283c'], dark: ['#523344', '#ffedf5'] },
    { id: 'THM-6', name: 'Verde', light: ['#e2f2ec', '#21483b'], dark: ['#264b40', '#e4fff3'] },
  ];
  let current;
  function tokens(node, id) {
    const item = palettes.find((item) => item.id === id) || palettes[3];
    for (const mode of ['light', 'dark']) {
      node.style.setProperty('--bubble-' + mode + '-bg', item[mode][0]);
      node.style.setProperty('--bubble-' + mode + '-fg', item[mode][1]);
    }
    return item.id;
  }
  function apply(id) {
    current = tokens(document.documentElement, id);
  }
  apply(sessionStorage.getItem('tema'));
  window.LMChatPalette = { palettes, tokens, apply, get: () => current };
})();
