// MathJax 3.2 keeps TeX definitions on the input jax, independent of numbering.
// Keep the existing CHTML output, fonts, menu and assistive MathML configuration.
window.Typesetting = (() => {
  function resetInput() {
    const { startup } = window.MathJax;
    const doc = startup.document;
    const [tex] = startup.getInputJax();
    tex.setAdaptor(startup.adaptor);
    tex.setMmlFactory(doc.mmlFactory);
    tex.initialize();
    startup.input[0] = doc.inputJax[0] = tex;
    startup.makeResetMethod('tex', tex);
    window.MathJax.texReset();
  }

  function clear() {
    const doc = window.MathJax.startup.document;
    if (!doc) return;
    window.MathJax.typesetClear();
    // CHTML also retains its last MathItem and output node outside doc.math.
    doc.outputJax.math = null;
    doc.outputJax.container = null;
    // The context-menu keyboard store is independent of the MathItem list.
    const menu = doc.menu?.menu;
    if (menu?.store) {
      menu.store.clear();
      menu.store._active = null;
      menu.mathItem = null;
    }
  }

  function diagnose(article) {
    // noerrors / noundefined can emit perfectly valid DOM on a resolved promise.
    const errors = article.querySelectorAll('mjx-container:has(mjx-merror, [data-mjx-error])').length;
    const undefinedCommands = [...article.querySelectorAll('mjx-assistive-mml mtext[mathcolor="red"]')]
      .filter((node) => /^\\[a-zA-Z]+$/.test(node.textContent));
    const unresolved = [...article.querySelectorAll('mjx-assistive-mml mtext')]
      .some((node) => /^\(?\?\?\?\)?$/.test(node.textContent));
    return Boolean(errors || undefinedCommands.length || unresolved);
  }

  // Retain only one previous, fully settled, simple article. It owns its
  // original MathItems and listeners, never a second live MathJax document.
  function detach(article, view) {
    if (!view?.shape || view.warning || view.shape.math.length > 360 ||
        article.querySelectorAll('*').length > 14000) return null;
    const items = [...window.MathJax.startup.document.math];
    if (items.length !== view.shape.math.length) return null;
    clear();
    const fragment = document.createDocumentFragment();
    while (article.firstChild) fragment.append(article.firstChild);
    return { ...view, items, fragment };
  }

  function attach(article, cached) {
    const doc = window.MathJax.startup.document;
    article.replaceChildren(cached.fragment);
    doc.math.push(...cached.items);
    doc.menu?.menu?.store?.insert(cached.items.map((item) => item.typesetRoot));
  }

  return { resetInput, clear, diagnose, detach, attach };
})();
