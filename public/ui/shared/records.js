(function () {
  'use strict';
  function info(lines) {
    const block = document.createElement('div');
    block.className = 'lm-record-info';
    lines.forEach((line, index) => {
      if (index && !line) return;
      const node = document.createElement(index ? 'small' : 'strong');
      node.textContent = String(line || '—');
      block.append(node);
    });
    return block;
  }
  function details(fields) {
    const list = document.createElement('dl');
    list.className = 'lm-record-fields';
    for (const [label, value] of fields) {
      const pair = document.createElement('div');
      const term = document.createElement('dt');
      term.textContent = label;
      const description = document.createElement('dd');
      description.textContent = String(value || '—');
      pair.append(term, description);
      list.append(pair);
    }
    return list;
  }
  window.LMRecords = { info, details };
})();
