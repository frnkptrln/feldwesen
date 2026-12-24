#!/usr/bin/env python3
"""Build brains/index.html: the simulation core, the page, the measured runs and their drift control and the cost test in one file.

Usage from the repository root: python3 brains/build.py
"""
import hashlib, html, json, os, statistics as stt
from collections import Counter

HERE = os.path.dirname(os.path.abspath(__file__))
read = lambda name: open(os.path.join(HERE, name), encoding='utf-8').read()

sim, page, runs_text, control_text, cost_text = read('src/sim.js'), read('src/page.html'), read('runs.jsonl'), read('control.jsonl'), read('cost.jsonl')
digest = hashlib.sha256((sim + page + runs_text + control_text + cost_text + read('build.py')).encode('utf-8')).hexdigest()

# the core is an IIFE for Node; in the page it becomes a named function the worker can be built from
head, tail = "(function (root) {", "})(typeof self !== 'undefined' ? self : this);"
assert sim.count(head) == 1 and sim.rstrip().endswith(tail)
simsrc = sim.replace(head, "function SIMSRC(root) {", 1).rstrip()[:-len(tail)] + "}\n"

rows = [json.loads(line) for line in runs_text.splitlines() if line.strip()]
ctl = [json.loads(line) for line in control_text.splitlines() if line.strip()]
modes = ['allein', 'beruehren', 'fressen']
seeds = sorted({r['seed'] for r in rows})
T = max(r['T'] for r in rows)
run = {(r['mode'], r['seed']): r for r in rows}
con = {(c['mode'], c['seed']): c for c in ctl}
assert set(run) == set(con) == {(m, s) for m in modes for s in seeds}
# the control must have run on exactly the measured worlds
for key, c in con.items():
    assert c['T'] == T and c['births'] == run[key]['births'] and abs(c['last']['H'] - run[key]['H']) < 0.0006, key

data, S = {'T': T, 'modes': {}}, {}
for m in modes:
    rs, cs = [run[m, s] for s in seeds], [con[m, s] for s in seeds]
    series = [[p[2] for p in r['tr']] for r in rs]
    L = min(len(x) for x in series)
    col = lambda f: [round(f(x[i] for x in series), 3) for i in range(L)]
    neutral = [[p['exp'] for p in c['tr']] for c in cs]
    data['modes'][m] = {'t': [0] + [p[0] for p in rs[0]['tr']][:L], 'mean': [0] + col(stt.mean), 'lo': [0] + col(min), 'hi': [0] + col(max),
                        'nt': [0] + [p['t'] for p in cs[0]['tr']], 'neutral': [0] + [round(stt.mean(x[i] for x in neutral), 3) for i in range(len(neutral[0]))]}
    fin = [x[L - 1] for x in series]
    S[m] = {'mean': stt.mean(fin), 'lo': min(fin), 'hi': max(fin),
            'neutral': stt.mean(c['last']['exp'] for c in cs), 'depth': stt.mean(c['last']['depth'] for c in cs),
            'founders': [c['last']['founders'] for c in cs], 'below': [c['last']['below'] for c in cs],
            'inside': [c['last']['g05'] <= c['last']['H'] <= c['last']['g95'] for c in cs]}
data['ymax'] = max(1, int(max(max(v['hi']) for v in data['modes'].values()) + 0.999))
K = ctl[0]['K']
inside = sum(sum(S[m]['inside']) for m in modes)
outside = [c for c in ctl if not c['last']['g05'] <= c['last']['H'] <= c['last']['g95']]

# the claims in the text must hold for these runs
assert all(run['allein', s]['tr'][-1][2] < min(run['beruehren', s]['tr'][-1][2], run['fressen', s]['tr'][-1][2]) for s in seeds)
assert len(rows) == 12 and inside == 11 and outside[0]['last']['below'] == 0       # eleven inside the neutral range, one below all
assert S['allein']['mean'] < S['allein']['neutral'] and S['fressen']['mean'] < S['fressen']['neutral']
assert all(b <= K / 5 for b in S['fressen']['below'])                              # eating: always in the lowest fifth
assert all(S['beruehren']['inside']) and min(S['beruehren']['below']) < K / 2 < max(S['beruehren']['below'])   # touch: both sides of the median
assert S['allein']['depth'] < S['beruehren']['depth'] < S['fressen']['depth']

# cost test: eating with free neurons against the usual cost, the same seeds, both read at the same tick.
# Each run counts as one number, how many of the K neutral traits lie below brain size.
# The usual cost for the first seeds comes from the control; seeds 1 to 8 also ran on to T.
tests = [json.loads(line) for line in cost_text.splitlines() if line.strip()]
CT = min(c['T'] for c in tests)
def arms(t):
    at = lambda c: next(p for p in c['tr'] if p['t'] == t)['below']
    free = {c['seed']: at(c) for c in tests if c.get('neuron') == 0 and c['T'] >= t}
    paid = {**{s: at(con['fressen', s]) for s in seeds}, **{c['seed']: at(c) for c in tests if 'neuron' not in c and c['T'] >= t}}
    assert set(free) == set(paid)
    return [free[s] for s in sorted(free)], [paid[s] for s in sorted(paid)]
def unpaired(x, y):
    """Exact two-sided permutation test on the rank sum of x; ways[k][s] counts the choices of k runs with doubled rank sum s."""
    pool, k = x + y, len(x)
    ranks = [2 * sum(b < a for b in pool) + pool.count(a) + 1 for a in pool]
    ways = [Counter() for _ in range(k + 1)]
    ways[0][0] = 1
    for r in ranks:
        for j in range(k, 0, -1):
            for s, c in ways[j - 1].items(): ways[j][s + r] += c
    mid = k * (len(pool) + 1)
    return sum(c for s, c in ways[k].items() if abs(s - mid) >= abs(sum(ranks[:k]) - mid)) / sum(ways[k].values())
def paired(x, y):
    """Exact two-sided sign-flip test on the differences seed by seed."""
    ways = Counter({0: 1})
    for a, b in zip(x, y):
        nxt = Counter()
        for s, c in ways.items(): nxt[s + a - b] += c; nxt[s - a + b] += c
        ways = nxt
    return sum(c for s, c in ways.items() if abs(s) >= abs(sum(x) - sum(y))) / 2 ** len(x)
assert all(c['mode'] == 'fressen' and c['K'] == K for c in tests)
free, paid = arms(CT)
free_mean, paid_mean, pval = stt.mean(free), stt.mean(paid), unpaired(free, paid)
LAST = 16                                                                          # the seeds added last, read alone
plast = unpaired(free[-LAST:], paid[-LAST:])
free_full, paid_full = arms(T)
low_full = sum(b <= K / 5 for b in paid_full)
assert len(free) == 32 and paid_mean < free_mean < K / 2 and pval < 0.05           # an effect is likely ...
assert plast > 0.05 and unpaired(free_full, paid_full) > 0.05                      # ... but not settled
for name, x, y in [(f'{len(free)} seeds, {CT} ticks', free, paid), (f'last {LAST} seeds, {CT} ticks', free[-LAST:], paid[-LAST:]), (f'{len(free_full)} seeds, {T} ticks', free_full, paid_full)]:
    print(f'cost test, {name}: free {stt.mean(x):.2f}, usual cost {stt.mean(y):.2f}, p = {unpaired(x, y):.3f}, paired by seed {paired(x, y):.3f}')

words = {'en': {4: 'four', 6: 'six', 8: 'eight'}, 'de': {4: 'vier', 6: 'sechs', 8: 'acht'}}
def num(v, lang, d=2):
    s = f"{v:,.{d}f}"
    return s.replace(',', 'X').replace('.', ',').replace('X', '.') if lang == 'de' else s
def span(lo, hi, lang, d=2):
    a, b = num(lo, lang, d), num(hi, lang, d)
    if d == 0 and hi - lo == 1: return f"{a} or {b}" if lang == 'en' else f"{a} oder {b}"
    return f"{a} to {b}" if lang == 'en' else f"{a} bis {b}"
def text(lang):
    n = lambda v, d=2: num(v, lang, d)
    word = lambda k: words[lang].get(k, str(k))
    w = word(len(seeds))
    P = lambda v, d: f'p\u00a0=\u00a0{n(v, d)}'
    f = lambda m: span(min(S[m]['founders']), max(S[m]['founders']), lang, 0)
    r = lambda m: span(S[m]['lo'], S[m]['hi'], lang)
    A, B, F = S['allein'], S['beruehren'], S['fressen']
    if lang == 'en': return {
        'h2': 'With others the brain grows, and chance is enough to explain it',
        'p1': (f"Every run starts with 5,000 founders without a hidden neuron. After {n(T, 0)} ticks the organisms carry {n(A['mean'])} neurons on average "
               f"when they are alone, {n(F['mean'])} when they can eat each other and {n(B['mean'])} when they only touch. "
               f"In all {w} seeds both worlds with others end above the world alone."),
        'p2': (f"That looks like an answer, but it is not one. In a control, {K} traits ride on the same family trees: they mutate like brain size, cost nothing and do nothing. "
               f"Such a neutral trait reaches {n(A['neutral'])} alone, {n(B['neutral'])} with touch and {n(F['neutral'])} with eating. The reason is the depth of the family trees: "
               f"by the end an organism has {n(A['depth'], 0)} generations behind it alone, {n(B['depth'], 0)} with touch and {n(F['depth'], 0)} with eating, "
               f"and every birth is a chance for a mutation."),
        'p3': (f"Measured against that, there is no sign in any of the three worlds that a brain pays. In {inside} of {len(rows)} runs brain size lies within the range of the neutral traits "
               f"(5th to 95th percentile), and in the twelfth below all {K}. Alone and with eating it stays below the neutral expectation on average, "
               f"with eating in all {w} runs in the lowest fifth. That fits a neuron that costs energy. Only with touch can it not be told apart from the neutral trait."),
        'p3b': (f"A further test with eating points the same way: {len(free)} seeds over {n(CT, 0)} ticks in which neurons cost nothing. "
                f"On average {n(free_mean, 0)} of the {K} neutral traits then lie below brain size, against {n(paid_mean, 0)} at the usual cost; pure chance would give {K // 2} "
                f"(permutation test, {P(pval, 3)}). So the cost probably does hold brains down, but that is not settled: the sample was enlarged twice after a look at the results, "
                f"and the last {LAST} seeds alone do not show it ({P(plast, 2)}). Over the full {n(T, 0)} ticks there are only {word(len(free_full))} seeds, too few to decide; "
                f"at the usual cost {word(low_full)} of those {word(len(paid_full))} runs end in the lowest fifth. Even a free brain shows no advantage."),
        'p4': (f"The runs are also less independent than they look. Of the 5,000 founding lineages, {f('allein')} survive to the end alone, {f('beruehren')} with touch "
               f"and {f('fressen')} with eating. By then each world consists of a few families, and one early mutation in a family that prevails moves the mean. "
               f"That is why the bands are so wide."),
        'p5': ("An earlier sketch made the brain a switch, and the network did not reliably beat the reflex. Here inheritance decides, and the brain still shows no advantage: "
               "what grows with others is the number of generations, and brain size drifts along."),
        'note': (f"Measured with this code in Node: {w} seeds per world over {n(T, 0)} ticks. The raw runs are in {{runs}}, the control in {{control}}, the cost test in {{cost}} (its usual-cost runs for seeds 1 to {len(seeds)} are the control). "
                 f"The solid line is the mean, the band the range across seeds (at the end: alone {r('allein')}, touch {r('beruehren')}, eat {r('fressen')}). "
                 f"The dashed line is what a neutral trait is expected to reach on the same family trees. "
                 f"A neuron costs 0.0004 energy per tick; ten neurons cost a third of the basal metabolism."),
    }
    return {
        'h2': 'Mit anderen wächst das Gehirn, und der Zufall reicht als Erklärung',
        'p1': (f"Alle Läufe beginnen mit 5.000 Gründern ohne verborgenes Neuron. Nach {n(T, 0)} Ticks tragen die Organismen im Mittel {n(A['mean'])} Neuronen, "
               f"wenn sie allein sind, {n(F['mean'])}, wenn sie sich fressen können, und {n(B['mean'])}, wenn sie sich nur berühren. "
               f"In allen {w} Seeds enden beide Welten mit anderen über der Welt allein."),
        'p2': (f"Das sieht nach einer Antwort aus, ist aber keine. In einer Kontrolle laufen {K} Merkmale auf denselben Stammbäumen mit: Sie mutieren wie die Gehirngröße, "
               f"kosten nichts und tun nichts. Ein solches neutrales Merkmal erreicht {n(A['neutral'])} allein, {n(B['neutral'])} beim Berühren und {n(F['neutral'])} beim Fressen. "
               f"Der Grund ist die Tiefe der Stammbäume: Am Ende hat ein Organismus allein {n(A['depth'], 0)} Generationen hinter sich, beim Berühren {n(B['depth'], 0)} "
               f"und beim Fressen {n(F['depth'], 0)}, und jede Geburt ist eine Gelegenheit für eine Mutation."),
        'p3': (f"Daran gemessen zeigt sich in keiner der drei Welten, dass sich ein Gehirn lohnt. In {inside} von {len(rows)} Läufen liegt die Gehirngröße in der Spanne der neutralen Merkmale "
               f"(5. bis 95. Perzentil), im zwölften unter allen {K}. Allein und beim Fressen bleibt sie im Mittel unter der neutralen Erwartung, "
               f"beim Fressen in allen {w} Läufen im untersten Fünftel. Das passt zu einem Neuron, das Energie kostet. "
               f"Nur beim Berühren lässt sie sich vom neutralen Merkmal nicht unterscheiden."),
        'p3b': (f"Ein weiterer Test beim Fressen weist in dieselbe Richtung: {len(free)} Seeds über {n(CT, 0)} Ticks, in denen Neuronen nichts kosten. "
                f"Im Mittel liegen dann {n(free_mean, 0)} der {K} neutralen Merkmale unter der Gehirngröße, bei den üblichen Kosten {n(paid_mean, 0)}; reiner Zufall ergäbe {K // 2} "
                f"(Permutationstest, {P(pval, 3)}). Wahrscheinlich halten die Kosten das Gehirn also klein, gesichert ist das nicht: Die Stichprobe wurde zweimal nach einem Blick auf die Ergebnisse vergrößert, "
                f"und die letzten {LAST} Seeds allein zeigen es nicht ({P(plast, 2)}). Über die vollen {n(T, 0)} Ticks gibt es nur {word(len(free_full))} Seeds, zu wenige für eine Entscheidung; "
                f"bei den üblichen Kosten enden {word(low_full)} dieser {word(len(paid_full))} Läufe im untersten Fünftel. Auch ein kostenloses Gehirn zeigt keinen Vorteil."),
        'p4': (f"Die Läufe sind außerdem weniger unabhängig, als sie aussehen. Von den 5.000 Gründerlinien sind am Ende allein {f('allein')} übrig, beim Berühren {f('beruehren')} "
               f"und beim Fressen {f('fressen')}. Jede Welt besteht dann aus wenigen Familien, und eine frühe Mutation in einer Familie, die sich durchsetzt, verschiebt das Mittel. "
               f"Deshalb sind die Flächen so breit."),
        'p5': ("In einer früheren Skizze war das Gehirn ein Schalter, und das Netz gewann gegen den Reflex nicht verlässlich. Hier entscheidet die Vererbung, "
               "und das Gehirn zeigt weiter keinen Vorteil: Mit anderen wächst die Zahl der Generationen, und die Gehirngröße driftet mit."),
        'note': (f"Gemessen mit genau diesem Code in Node: {w} Seeds je Welt über {n(T, 0)} Ticks. Die Rohdaten liegen in {{runs}}, die Kontrolle in {{control}}, der Kostentest in {{cost}} (die Läufe mit üblichen Kosten für die Seeds 1 bis {len(seeds)} sind die der Kontrolle). "
                 f"Die durchgezogene Linie ist das Mittel, die Fläche die Spanne über die Seeds (am Ende: allein {r('allein')}, berühren {r('beruehren')}, fressen {r('fressen')}). "
                 f"Die gestrichelte Linie zeigt, was ein neutrales Merkmal auf denselben Stammbäumen erwarten lässt. "
                 f"Ein Neuron kostet 0,0004 Energie pro Tick, zehn Neuronen kosten ein Drittel des Grundumsatzes."),
    }

E = html.escape
REPO = 'https://github.com/frnkptrln/feldwesen/blob/main/brains/'
def block(lang, inner):
    return f'<div data-lang="{lang}"' + (' hidden' if lang == 'de' else '') + f'>{inner}</div>'
def both(fn):
    return ''.join(block(lang, fn(text(lang))) for lang in ('en', 'de'))
def note(t):
    return E(t['note']).replace('{runs}', f'<a href="{REPO}runs.jsonl">runs.jsonl</a>').replace('{control}', f'<a href="{REPO}control.jsonl">control.jsonl</a>').replace('{cost}', f'<a href="{REPO}cost.jsonl">cost.jsonl</a>')
legend = ''.join(f'<span><i style="background:{c}"></i><span data-de="{de}">{en}</span></span>'
                 for en, de, c in [('Alone', 'Allein', '#8f9a86'), ('Touch', 'Berühren', '#caacff'), ('Eat', 'Fressen', '#dcf980')])
legend += '<span><i class="dash"></i><span data-de="Neutrales Merkmal">Neutral trait</span></span>'
results = (both(lambda t: f"<h2>{E(t['h2'])}</h2><p>{E(t['p1'])}</p><p>{E(t['p2'])}</p>")
           + '<div class="rgrid"><div><div class="rchart"><svg id="rsvg" role="img" '
             'aria-label="Mean brain size over time in the three worlds, with the expectation for a neutral trait" '
             'data-de-aria-label="Mittlere Gehirngröße über die Zeit in den drei Welten, dazu die Erwartung für ein neutrales Merkmal"></svg></div>'
           + f'<div class="legend">{legend}</div></div><div>' + both(lambda t: f"<p>{E(t['p3'])}</p><p>{E(t['p3b'])}</p>") + '</div></div>'
           + both(lambda t: f"<p>{E(t['p4'])}</p><p>{E(t['p5'])}</p>")
           + both(lambda t: f'<p class="note">{note(t)}</p>'))

out = (page.replace('/*SIMSRC*/', simsrc).replace('<!--RESULTS-->', results).replace('/*RESDATA*/', json.dumps(data, separators=(',', ':')))
           .replace('<meta name="color-scheme" content="dark">', f'<meta name="color-scheme" content="dark">\n<meta name="build-sha256" content="{digest}">', 1))
assert '/*SIMSRC*/' not in out and '<!--RESULTS-->' not in out and '/*RESDATA*/' not in out
open(os.path.join(HERE, 'index.html'), 'w', encoding='utf-8').write(out)
print('brains/index.html', len(out), 'bytes, build', digest[:12])
