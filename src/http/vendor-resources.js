'use strict';
const path = require('path'),
  fs = require('fs');
const root = path.resolve(__dirname, '../../node_modules');
const files = {
  'flatpickr.min.js': ['flatpickr', 'dist/flatpickr.min.js'],
  'flatpickr.min.css': ['flatpickr', 'dist/flatpickr.min.css'],
  'flatpickr-pt.js': ['flatpickr', 'dist/l10n/pt.js'],
  'jquery.min.js': ['jquery', 'dist/jquery.min.js'],
  'bootstrap.bundle.min.js': ['bootstrap', 'dist/js/bootstrap.bundle.min.js'],
  'datatables.min.js': ['datatables.net', 'js/dataTables.min.js'],
  'datatables.min.css': ['datatables.net-dt', 'css/dataTables.dataTables.min.css'],
  'moment.min.js': ['moment', 'min/moment.min.js'],
  'daterangepicker.js': ['daterangepicker', 'daterangepicker.js'],
  'daterangepicker.css': ['daterangepicker', 'daterangepicker.css'],
  'sweetalert2.all.min.js': ['sweetalert2', 'dist/sweetalert2.all.min.js'],
  'papaparse.min.js': ['papaparse', 'papaparse.min.js'],
  'jquery.mask.min.js': ['jquery-mask-plugin', 'dist/jquery.mask.min.js'],
};
function mount(app) {
  for (const [name, [pkg, file]] of Object.entries(files)) {
    const filename = path.join(root, pkg, file);
    if (!fs.existsSync(filename)) throw Error('Browser asset missing: ' + name);
    app.get('/vendor/' + name, (_req, res) =>
      res.sendFile(filename, {
        headers: { 'Cache-Control': 'public, max-age=0, must-revalidate' },
      }),
    );
  }
}
module.exports = { mount, files };
