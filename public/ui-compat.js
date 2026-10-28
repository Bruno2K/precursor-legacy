(function (root) {
  'use strict';
  function install() {
    if (!root.jQuery || !root.bootstrap) return;
    root.jQuery.fn.modal = function (option) {
      return this.each(function () {
        var options = option && typeof option === 'object' ? option : {};
        var modal = root.bootstrap.Modal.getOrCreateInstance(this, options);
        if (typeof option === 'string') {
          if (['show', 'hide', 'toggle', 'dispose', 'handleUpdate'].includes(option))
            modal[option]();
        } else if (options.show !== false) modal.show();
      });
    };
    root.jQuery.fn.modal.Constructor = root.bootstrap.Modal;
  }
  install();
  if (document.readyState === 'loading')
    document.addEventListener('DOMContentLoaded', install, { once: true });
  if (root.DataTable) root.DataTable.defaults.deferRender = false;
})(window);
