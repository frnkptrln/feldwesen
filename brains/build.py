#!/usr/bin/env python3
"""Build brains/index.html: the simulation core, the page and the measured runs in one file.

Usage from the repository root: python3 brains/build.py
"""
import hashlib, html, json, os, statistics as stt

HERE = os.path.dirname(os.path.abspath(__file__))
read = lambda name: open(os.path.join(HERE, name), encoding='utf-8').read()

sim, page, runs_text = read('src/sim.js'), read('src/page.html'), read('runs.jsonl')
digest = hashlib.sha256((sim + page + runs_text).encode('utf-8')).hexdigest()

# the core is an IIFE for Node; in the page it becomes a named function the worker can be built from
head, tail = "(function (root) {", "})(typeof self !== 'undefined' ? self : this);"
assert sim.count(head) == 1 and sim.rstrip().endswith(tail)
simsrc = sim.replace(head, "function SIMSRC(root) {", 1).rstrip()[:-len(tail)] + "}\n"

rows = [json.loads(line) for line in runs_text.splitlines() if line.strip()]
modes = ['allein', 'beruehren', 'fressen']
data, summary = {'T': max(r['T'] for r in rows), 'modes': {}}, {}
for m in modes:
    rs = [r for r in rows if r['mode'] == m]
    series = [[p[2] for p in r['tr']] for r in rs]
    L = min(len(s) for s in series)
    ts = [p[0] for p in rs[0]['tr']][:L]
    col = lambda f: [round(f(s[i] for s in series), 3) for i in range(L)]
    data['modes'][m] = {'t': [0] + ts, 'mean': [0] + col(stt.mean), 'lo': [0] + col(min), 'hi': [0] + col(max)}
    fin = [s[L - 1] for s in series]
    summary[m] = {'n': len(rs), 'mean': stt.mean(fin), 'lo': min(fin), 'hi': max(fin), 'births': stt.mean(r['births'] for r in rs)}
data['ymax'] = max(1, int(max(max(v['hi']) for v in data['modes'].values()) + 0.999))

by = {}
for r in rows: by.setdefault(r['seed'], {})[r['mode']] = r['tr'][-1][2]
full = sorted(s for s, v in by.items() if len(v) == 3)
touch_top = sum(1 for s in full if by[s]['beruehren'] > max(by[s]['allein'], by[s]['fressen']))
alone_low = sum(1 for s in full if by[s]['allein'] < min(by[s]['beruehren'], by[s]['fressen']))
touch_rising = sum(1 for r in rows if r['mode'] == 'beruehren' and r['tr'][-1][2] > r['tr'][-11][2])
n_touch = sum(1 for r in rows if r['mode'] == 'beruehren')
# the claims in the text must hold for these runs
assert alone_low == len(full) and touch_rising == n_touch and summary['beruehren']['births'] < summary['allein']['births']

words = {'en': {4: 'four', 3: 'three'}, 'de': {4: 'vier', 3: 'drei'}}
def num(v, lang, d=2):
    s = f"{v:,.{d}f}"
    return s.replace(',', 'X').replace('.', ',').replace('X', '.') if lang == 'de' else s
def rng(m, lang):
    a, b = num(summary[m]['lo'], lang), num(summary[m]['hi'], lang)
    return f"{a} to {b}" if lang == 'en' else f"{a} bis {b}"
S, T, nseed = summary, data['T'], len(full)
w = lambda lang, k: words[lang].get(k, str(k))
text = {
  'en': {
    'h2': 'With others the brain grows, alone it does not',
    'p1': (f"Every run starts with 5,000 founders without a hidden neuron. After {num(T, 'en', 0)} ticks the organisms carry "
           f"{num(S['allein']['mean'], 'en')} neurons on average when they are alone, {num(S['fressen']['mean'], 'en')} when they can eat each other "
           f"and {num(S['beruehren']['mean'], 'en')} when they only touch. In all {w('en', nseed)} seeds both worlds with others end above the world alone, "
           f"and touch leads in {w('en', touch_top)} of {w('en', nseed)}. Alone the curve stays flat; with touch it is still rising in every run when the runs end."),
    'p2': ("The effect is small, less than half a neuron on average, but it has a direction: here a brain pays only once others are around. "
           "More chance does not explain it: with touch there were even fewer births than alone, and so fewer occasions for a new neuron. "
           "In most runs brains grow less with eating than with mere touch, which was not expected. One possible explanation: whoever can be eaten "
           "mainly needs kin nearby, and the inherited attraction already provides that, without a brain."),
    'p3': ("An earlier sketch made the brain a switch, and the network did not reliably beat the reflex. "
           "Here inheritance decides, and the answer depends on what the world is made of."),
    'note': (f"Measured with this code in Node: {w('en', nseed)} seeds per world over {num(T, 'en', 0)} ticks, the raw runs are in {{runs}}. "
             f"The line is the mean, the band the range across seeds (at the end: alone {rng('allein', 'en')}, touch {rng('beruehren', 'en')}, "
             f"eat {rng('fressen', 'en')}). A neuron costs 0.0004 energy per tick; ten neurons cost a third of the basal metabolism."),
  },
  'de': {
    'h2': 'Mit anderen wächst das Gehirn, allein nicht',
    'p1': (f"Alle Läufe beginnen mit 5.000 Gründern ohne verborgenes Neuron. Nach {num(T, 'de', 0)} Ticks tragen die Organismen im Mittel "
           f"{num(S['allein']['mean'], 'de')} Neuronen, wenn sie allein sind, {num(S['fressen']['mean'], 'de')}, wenn sie sich fressen können, "
           f"und {num(S['beruehren']['mean'], 'de')}, wenn sie sich nur berühren. In allen {w('de', nseed)} Seeds enden beide Welten mit anderen über der Welt allein, "
           f"Berühren liegt in {w('de', touch_top)} von {w('de', nseed)} vorn. Allein bleibt die Kurve flach, beim Berühren steigt sie in allen Läufen noch, als sie enden."),
    'p2': ("Der Effekt ist klein, im Mittel weniger als ein halbes Neuron, aber er hat eine Richtung: Ein Gehirn lohnt sich hier erst, wenn andere da sind. "
           "Mehr Zufall erklärt das nicht: Beim Berühren gab es sogar weniger Geburten als allein, also weniger Gelegenheiten für ein neues Neuron. "
           "Dass das Gehirn beim Fressen meist weniger wächst als beim bloßen Berühren, war nicht erwartet. Eine mögliche Erklärung: Wer gefressen werden kann, "
           "braucht vor allem Verwandte um sich, und das regelt schon die erbliche Anziehung, ohne Gehirn."),
    'p3': ("In einer früheren Skizze war das Gehirn ein Schalter, und das Netz gewann gegen den Reflex nicht verlässlich. "
           "Hier entscheidet die Vererbung, und die Antwort hängt davon ab, woraus die Welt besteht."),
    'note': (f"Gemessen mit genau diesem Code in Node: {w('de', nseed)} Seeds je Welt über {num(T, 'de', 0)} Ticks, die Rohdaten liegen in {{runs}}. "
             f"Die Linie ist das Mittel, die Fläche die Spanne über die Seeds (am Ende: allein {rng('allein', 'de')}, berühren {rng('beruehren', 'de')}, "
             f"fressen {rng('fressen', 'de')}). Ein Neuron kostet 0,0004 Energie pro Tick, zehn Neuronen kosten ein Drittel des Grundumsatzes."),
  },
}
E = html.escape
def block(lang, inner):
    return f'<div data-lang="{lang}"' + (' hidden' if lang == 'de' else '') + f'>{inner}</div>'
def both(fn):
    return ''.join(block(lang, fn(text[lang])) for lang in ('en', 'de'))
legend = ''.join(f'<span><i style="background:{c}"></i><span data-de="{de}">{en}</span></span>'
                 for en, de, c in [('Alone', 'Allein', '#8f9a86'), ('Touch', 'Berühren', '#caacff'), ('Eat', 'Fressen', '#dcf980')])
results = (both(lambda t: f"<h2>{E(t['h2'])}</h2><p>{E(t['p1'])}</p>")
           + '<div class="rgrid"><div><div class="rchart"><svg id="rsvg" role="img" aria-label="Mean brain size over time in the three worlds" '
             'data-de-aria-label="Mittlere Gehirngröße über die Zeit in den drei Welten"></svg></div>'
           + f'<div class="legend">{legend}</div></div><div>' + both(lambda t: f"<p>{E(t['p2'])}</p><p>{E(t['p3'])}</p>") + '</div></div>'
           + both(lambda t: '<p class="note">' + E(t['note']).replace('{runs}', '<a href="https://github.com/frnkptrln/feldwesen/blob/main/brains/runs.jsonl">runs.jsonl</a>') + '</p>'))

out = (page.replace('/*SIMSRC*/', simsrc).replace('<!--RESULTS-->', results).replace('/*RESDATA*/', json.dumps(data, separators=(',', ':')))
           .replace('<meta name="color-scheme" content="dark">', f'<meta name="color-scheme" content="dark">\n<meta name="build-sha256" content="{digest}">', 1))
assert '/*SIMSRC*/' not in out and '<!--RESULTS-->' not in out and '/*RESDATA*/' not in out
open(os.path.join(HERE, 'index.html'), 'w', encoding='utf-8').write(out)
print('brains/index.html', len(out), 'bytes, build', digest[:12])
