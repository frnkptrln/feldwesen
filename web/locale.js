// Markup carries the English text and the German wording next to each other.
function colonyLocale() {
  const staticText = Array.from(document.querySelectorAll('[data-de]'), node => ({
    node, en: node.textContent, de: node.dataset.de
  }));
  const attributes = [];
  for (const name of ['title', 'aria-label']) {
    for (const node of document.querySelectorAll('[data-de-' + name + ']')) {
      attributes.push({node, name, en: node.getAttribute(name), de: node.getAttribute('data-de-' + name)});
    }
  }
  const initialURL = new URL(location.href);
  let language = initialURL.searchParams.get('lang') === 'de' ? 'de' : 'en';
  let numbers, energy;
  const links = document.querySelectorAll('[data-language]');

  function apply(next) {
    language = next;
    document.documentElement.lang = language;
    const locale = language === 'de' ? 'de-DE' : 'en-GB';
    numbers = new Intl.NumberFormat(locale);
    energy = new Intl.NumberFormat(locale, {minimumFractionDigits: 2, maximumFractionDigits: 2});
    for (const entry of staticText) entry.node.textContent = entry[language];
    for (const entry of attributes) entry.node.setAttribute(entry.name, entry[language]);
    const pieces = language === 'de' ? '../pieces/?lang=de#feldwesen' : '../pieces/#feldwesen';
    document.getElementById('returnToPieces').href = location.protocol === 'file:'
      ? new URL(pieces, 'https://frnkptrln.github.io/feldwesen/').href : pieces;
    for (const link of links) {
      const url = new URL(location.href);
      url.searchParams.set('lang', link.dataset.language);
      link.href = url.href;
      if (link.dataset.language === language) link.setAttribute('aria-current', 'true');
      else link.removeAttribute('aria-current');
    }
  }

  apply(language);
  return {
    bind(onChange) {
      for (const link of links) {
        link.addEventListener('click', event => {
          if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
          event.preventDefault();
          if (link.dataset.language === language) return;
          // A downloaded local file may disallow updating its URL. It can still switch in place.
          try { window.history.replaceState(window.history.state, '', link.href); } catch {}
          apply(link.dataset.language);
          onChange();
        });
      }
    },
    text(en, de) { return language === 'de' ? de : en; },
    number(value) { return numbers.format(value); },
    energy(value) { return energy.format(value); }
  };
}
