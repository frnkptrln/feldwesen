const assert = require('node:assert/strict');
const {readFileSync} = require('node:fs');
const {join} = require('node:path');
const {runInNewContext} = require('node:vm');
const test = require('node:test');

const source = readFileSync(join(__dirname, '../web/locale.js'), 'utf8');
function fixture(address) {
  const location = new URL(address);
  const title = {textContent: 'Live culture', dataset: {de: 'Lebendkultur'}};
  const back = {};
  const links = ['en', 'de'].map(language => ({
    dataset: {language},
    setAttribute(key, value) { this[key] = value; },
    removeAttribute(key) { delete this[key]; },
    addEventListener(type, callback) { this.click = callback; }
  }));
  const document = {
    documentElement: {},
    querySelectorAll(selector) {
      if (selector === '[data-language]') return links;
      if (selector === '[data-de]') return [title];
      return [];
    },
    getElementById() { return back; }
  };
  const window = {history: {replaceState(state, name, url) { location.href = url; }}};
  const language = runInNewContext(source + '\ncolonyLocale()', {URL, Intl, location, document, window});
  return {language, location, title, back, links, document};
}

test('English default, direct German entry and local-file return destinations', () => {
  for (const query of ['', '?lang=xx', '?lang=en']) {
    const page = fixture('https://frnkptrln.github.io/feldwesen/' + query);
    assert.equal(page.document.documentElement.lang, 'en');
    assert.equal(page.title.textContent, 'Live culture');
    assert.equal(page.back.href, '../pieces/#feldwesen');
  }
  const german = fixture('file:///tmp/Feldwesen.html?lang=de');
  assert.equal(german.title.textContent, 'Lebendkultur');
  assert.equal(german.language.number(1.5), '1,5');
  assert.equal(german.back.href, 'https://frnkptrln.github.io/pieces/?lang=de#feldwesen');
});

test('switching in place preserves query parameters, fragment and native modifier-clicks', () => {
  const page = fixture('https://frnkptrln.github.io/feldwesen/?seed=42#visit');
  let updates = 0;
  page.language.bind(() => { updates++; });
  const click = {button: 0, preventDefault() {}};
  page.links[1].click({...click, metaKey: true});
  assert.equal(updates, 0);
  page.links[1].click(click);
  assert.equal(page.title.textContent, 'Lebendkultur');
  assert.equal(page.links[1]['aria-current'], 'true');
  assert.equal(page.location.searchParams.get('seed'), '42');
  assert.equal(page.location.searchParams.get('lang'), 'de');
  assert.equal(page.location.hash, '#visit');
  page.links[0].click(click);
  assert.equal(updates, 2);
  assert.equal(page.title.textContent, 'Live culture');
  assert.equal(page.language.number(1.5), '1.5');
});
