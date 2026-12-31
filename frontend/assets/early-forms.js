/** Keep early submissions in the DOM until Angular owns the form; never serialize credentials or navigate. */
(function () {
  var pending = new Set();

  function hold(event) {
    var form = event.target;

    if (!(form instanceof HTMLFormElement)) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    pending.add(form);
  }

  document.addEventListener('submit', hold, true);
  document.addEventListener(
    'bx-forms-ready',
    function () {
      document.removeEventListener('submit', hold, true);
      pending.forEach(function (form) {
        if (form.isConnected) {
          form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
        }
      });
      pending.clear();
    },
    { once: true }
  );
})();
