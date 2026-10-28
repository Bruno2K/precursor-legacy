'use strict';
const fs = require('node:fs'),
  path = require('node:path');
function installTransport(window) {
  if (!window.LMTransport)
    window.eval(
      fs.readFileSync(path.join(__dirname, '../../public/ui/shared/transport.js'), 'utf8'),
    );
}
function installHistoryView(window) {
  for (const file of ['dates', 'conversation-view', 'messages', 'modal-actions', 'workspace']) {
    window.eval(
      fs.readFileSync(
        path.join(__dirname, '../../public/features/attendance', file + '.js'),
        'utf8',
      ),
    );
  }
}
module.exports = { installTransport, installHistoryView };
