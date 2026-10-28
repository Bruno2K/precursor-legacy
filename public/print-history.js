(function (root) {
  'use strict';
  root.LMPrintHistory = function () {
    var source = document.getElementById('chathistory');
    if (!source || !source.textContent.trim()) {
      alert('Não há histórico para imprimir.');
      return false;
    }
    var popup = root.open('', '_blank', 'width=850,height=700');
    if (!popup) {
      alert('Permita a abertura da janela de impressão.');
      return false;
    }
    var doc = popup.document;
    doc.title = 'Histórico de atendimento';
    doc.documentElement.lang = 'pt-BR';
    var style = doc.createElement('style');
    style.textContent =
      'body{font:14px/1.6 Arial,sans-serif;color:#172b36;margin:32px}pre{white-space:pre-wrap;overflow-wrap:anywhere;font:inherit}button{padding:10px 16px;margin-bottom:20px}@media print{button{display:none}body{margin:10mm}}';
    doc.head.appendChild(style);
    var heading = doc.createElement('h1');
    heading.textContent = 'Histórico de atendimento';
    doc.body.appendChild(heading);
    var button = doc.createElement('button');
    button.type = 'button';
    button.textContent = 'Imprimir / Salvar PDF';
    button.addEventListener('click', () => popup.print());
    doc.body.appendChild(button);
    var content = doc.createElement('pre');
    content.textContent = source.innerText || source.textContent;
    doc.body.appendChild(content);
    popup.opener = null;
    return false;
  };
})(window);
