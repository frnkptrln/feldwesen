#!/usr/bin/env python3
"""Build brains/index.html: the simulation core, the page, the measured runs, their drift control, the cost test and the planting test in one file.

Usage from the repository root: python3 brains/build.py
"""
import hashlib, html, json, os, statistics as stt
from collections import Counter

HERE = os.path.dirname(os.path.abspath(__file__))
read = lambda name: open(os.path.join(HERE, name), encoding='utf-8').read()

sim, page, runs_text, control_text, cost_text, night_text = read('src/sim.js'), read('src/page.html'), read('runs.jsonl'), read('control.jsonl'), read('cost.jsonl'), read('night.jsonl')
digest = hashlib.sha256((sim + page + runs_text + control_text + cost_text + night_text + read('build.py')).encode('utf-8')).hexdigest()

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

# day and night: does a planted neuron pay, and do brains grow? (brains/night.js)
nrows = [json.loads(line) for line in night_text.splitlines() if line.strip()]
V = ['night', 'always', 'ready', 'lie']
grown = {v: sorted((r for r in nrows if r['variant'] == v and r['T'] == T and 'price' not in r), key=lambda r: r['seed']) for v in V}
priced = [r for r in nrows if 'price' in r]
long = [r for r in nrows if r['T'] > T]
NS = [r['seed'] for r in grown['night']]
assert len(NS) == 8 and all([r['seed'] for r in grown[v]] == NS for v in V)
share = lambda r, arm='plant', i=-1: 100 * r[arm][i][1] / r[arm][i][2]
rate = lambda rs, part, i: 1000 * sum(r['bites'][part][i] for r in rs) / sum(r['bites'][part][0] for r in rs)      # attacks per 1,000 organisms and tick
hits = lambda rs, *parts: 100 * sum(r['bites'][p][1] for r in rs for p in parts) / sum(r['bites'][p][1] + r['bites'][p][2] for r in rs for p in parts)
def uniform(bs):
    """Exact two-sided test of the sum of the ranks bs against runs in which every rank from 0 to K is equally likely."""
    ways = Counter({0: 1})
    for _ in bs:
        nxt = Counter()
        for s, c in ways.items():
            for b in range(K + 1): nxt[s + b] += c
        ways = nxt
    mid = len(bs) * K
    return sum(c for s, c in ways.items() if abs(2 * s - mid) >= abs(2 * sum(bs) - mid)) / (K + 1) ** len(bs)
N = {'plant': [share(r) for r in grown['night']], 'idle': [share(r, 'idle') for r in grown['night']], 'start': [share(r, 'plant', 0) for r in grown['night']],
     'H': stt.mean(r['H'] for r in grown['night']), 'neutral': stt.mean(r['gmean'] for r in grown['night']), 'below': [r['below'] for r in grown['night']]}
prices = sorted({r['price'] for r in priced})
paying = {p: sum(share(r) > share(r, 'plant', 0) for r in priced if r['price'] == p) for p in prices}
last_paying = max(p for p in prices if paying[p] >= 5)
USUAL, BASAL = 0.0004, 0.012
for v in V:
    b = [r['below'] for r in grown[v]]
    print(f"day and night, {v}: brain size {stt.mean(r['H'] for r in grown[v]):.2f}, neutral {stt.mean(r['gmean'] for r in grown[v]):.2f}, neutral traits below {b}, p = {uniform(b):.4f}; "
          f"planted {min(map(share, grown[v])):.1f} to {max(map(share, grown[v])):.1f} %, idle {min(share(r, 'idle') for r in grown[v]):.1f} to {max(share(r, 'idle') for r in grown[v]):.1f} %, "
          f"cut {stt.mean(share(r, 'cut') for r in grown[v]):.1f} % of {stt.mean(share(r, 'cut', 0) for r in grown[v]):.1f} %; won and lost by day {rate(grown[v], 'day', 1):.1f} {rate(grown[v], 'day', 2):.1f}, at night {rate(grown[v], 'night', 1):.1f} {rate(grown[v], 'night', 2):.1f}")
print('day and night, seeds in which the planted neuron spreads at a price of', paying, '| long runs', [(r['seed'], r['T'], r['H'], r['gmean'], r['below'], r['depth'], r['bites']['night']) for r in long])
control_shares = [share(r) for v in V[1:] for r in grown[v]]
quiet = sum(r['bites']['night'][1] == 0 for r in grown['night'])
gens = min(r['depth'] for r in long)
assert all(a > b for a, b in zip(N['plant'], N['idle'])) and min(N['plant']) > max(N['start'])       # planted, the neuron spreads in every run ...
assert max(control_shares) < 5 and stt.mean(control_shares) < stt.mean(N['start'])                  # ... and in none of the controls
assert paying[last_paying] == 8 and last_paying > BASAL and all(paying[p] < 5 for p in prices if p > last_paying)
assert N['H'] < N['neutral'] and stt.mean(N['below']) < K / 2                                       # yet brains do not grow
assert hits(grown['night'], 'day') > 95 and rate(grown['night'], 'night', 1) < 10 and quiet == 5    # reflexes hunt by day only
assert hits(grown['always'], 'day', 'night') > 98 and rate(grown['ready'], 'night', 1) > 300
assert len(long) == 2 and all(r['T'] == 60000 and r['variant'] == 'night' and r['below'] < K / 2 and r['bites']['night'][1] == 0 and share(r) <= share(r, 'plant', 0) for r in long)   # nor after ten times as long, and then the planted neuron no longer spreads
curve = lambda rs, arm='plant': [round(stt.mean(share(r, arm, i) for r in rs), 2) for i in range(11)]
data['night'] = {'t': [row[0] for row in grown['night'][0]['plant']], 'runs': [[round(share(r, 'plant', i), 1) for i in range(11)] for r in grown['night']],
                 'plant': curve(grown['night']), 'idle': curve(grown['night'], 'idle'), 'always': curve(grown['always']), 'ready': curve(grown['ready']), 'lie': curve(grown['lie'])}

words = {'en': {2: 'two', 4: 'four', 5: 'five', 6: 'six', 8: 'eight', 40: 'forty', 80: 'eighty'}, 'de': {2: 'zwei', 4: 'vier', 5: 'fünf', 6: 'sechs', 8: 'acht', 40: 'Vierzigfachen', 80: 'Achtzigfachen'}}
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
    pc = lambda v: n(v, 0) + ('%' if lang == 'en' else '\u00a0%')
    times, over = word(round(last_paying / USUAL)), word(round(min(p for p in prices if p > last_paying) / USUAL))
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
                f"On average {n(free_mean, 0)} of the {K} neutral traits then lie below brain size, against {n(paid_mean, 0)} at the usual cost "
                f"(permutation test, {P(pval, 3)}); pure chance would give {K // 2}. So the cost probably does hold brains down, but that is not settled: the sample was enlarged twice after a look at the results, "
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
        'n_h2': 'A brain can pay and still not grow',
        'n1': ("When would a brain pay? A reflex adds up its senses; it cannot reverse its answer to one sense because of another. So a brain should pay as soon as the same signal means opposite things. "
               "The fourth world, Day and night, is built for that. Everybody can bite everybody, and strength is stored energy. By day the stronger one gets the bite, at night the weaker one, whoever attacks. "
               "A weaker neighbour is food by day and a danger at night."), 'watch': 'Watch this world',
        'n2': (f"The reflexes learn half of it. After {n(T, 0)} ticks they hunt by day, win {pc(hits(grown['night'], 'day'))} of their attacks and land {n(rate(grown['night'], 'day', 1), 0)} bites per 1,000 organisms and tick. "
               f"At night it is {n(rate(grown['night'], 'night', 1), 0)}, and in {word(quiet)} of {word(len(NS))} runs none at all. "
               f"Brains do not grow: on average an organism carries {n(N['H'])} neurons, a neutral trait reaches {n(N['neutral'])}."),
        'n3': (f"Yet a brain pays here at once. One organism in fifty is given a single neuron. It fires when its owner is the weaker one and it is night, and then the organism bites. "
               f"Five days later they and their descendants make up {pc(stt.mean(N['plant']))} of the population ({pc(min(N['plant']))} to {pc(max(N['plant']))} in {word(len(NS))} runs). "
               f"With the same neuron disconnected it is {pc(stt.mean(N['idle']))}. It even spreads at {times} times the usual price, which is more than the whole basal metabolism; at {over} times it no longer does."),
        'n4': (f"What is paid for is the contradiction. If the stronger one always wins, a reflex is enough: it wins {pc(hits(grown['always'], 'day', 'night'))} of its attacks, and the planted neuron dies out. "
               f"If an extra sense says strength times day, the reflexes hunt at night by themselves, with {n(rate(grown['ready'], 'night', 1), 0)} bites, and the neuron gains nothing. "
               "If the sense of strength lies, it gains nothing either."),
        'n5': (f"Evolution does not find this neuron. It takes five weights of size 3 to 4, a mutation shifts a weight by about 0.3, and as long as the neuron cannot overrule the reflex it only costs. "
               f"{word(len(long)).capitalize()} runs over {n(long[0]['T'], 0)} ticks, more than {n(gens // 100 * 100, 0)} generations, did not find it either; by then the reflexes are so firm that a neuron of this size no longer overrules them. "
               "This also limits the answer above: that brains do not grow does not show that they would not pay."),
        'n_note': (f"Measured with brains/night.js: {word(len(NS))} seeds per variant over {n(T, 0)} ticks, then five days of {n(200, 0)} ticks after planting. The raw runs are in {{night}}. "
                   "The comparisons in the picture: the neuron disconnected, the stronger one always winning, the extra sense, the lying sense. Dark stripes are nights."),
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
                f"Im Mittel liegen dann {n(free_mean, 0)} der {K} neutralen Merkmale unter der Gehirngröße, bei den üblichen Kosten {n(paid_mean, 0)} "
                f"(Permutationstest, {P(pval, 3)}); reiner Zufall ergäbe {K // 2}. Wahrscheinlich halten die Kosten das Gehirn also klein, gesichert ist das nicht: Die Stichprobe wurde zweimal nach einem Blick auf die Ergebnisse vergrößert, "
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
        'n_h2': 'Ein Gehirn kann sich lohnen und trotzdem nicht wachsen',
        'n1': ("Wann würde sich ein Gehirn lohnen? Ein Reflex zählt seine Sinne zusammen; er kann seine Antwort auf einen Sinn nicht wegen eines anderen umkehren. Ein Gehirn sollte sich also lohnen, sobald dasselbe Signal Gegensätzliches bedeutet. "
               "Dafür ist die vierte Welt gebaut, Tag und Nacht. Jeder kann jeden beißen, und Stärke ist gespeicherte Energie. Am Tag bekommt der Stärkere den Bissen, nachts der Schwächere, egal wer angreift. "
               "Ein schwächerer Nachbar ist am Tag Futter und nachts eine Gefahr."), 'watch': 'Diese Welt ansehen',
        'n2': (f"Die Reflexe lernen die Hälfte davon. Nach {n(T, 0)} Ticks jagen sie am Tag, gewinnen {pc(hits(grown['night'], 'day'))} ihrer Angriffe und landen {n(rate(grown['night'], 'day', 1), 0)} Bisse je 1.000 Organismen und Tick. "
               f"Nachts sind es {n(rate(grown['night'], 'night', 1), 0)}, in {word(quiet)} von {word(len(NS))} Läufen kein einziger. "
               f"Gehirne wachsen nicht: Im Mittel trägt ein Organismus {n(N['H'])} Neuronen, ein neutrales Merkmal erreicht {n(N['neutral'])}."),
        'n3': (f"Dabei lohnt sich ein Gehirn hier sofort. Jeder fünfzigste Organismus bekommt ein einzelnes Neuron. Es feuert, wenn sein Träger der Schwächere ist und es Nacht ist, und dann beißt der Organismus. "
               f"Fünf Tage später stellen die Träger und ihre Nachkommen {pc(stt.mean(N['plant']))} der Population ({pc(min(N['plant']))} bis {pc(max(N['plant']))} in {word(len(NS))} Läufen). "
               f"Ist dasselbe Neuron nicht angeschlossen, sind es {pc(stt.mean(N['idle']))}. Es breitet sich sogar beim {times} des üblichen Preises aus, das ist mehr als der ganze Grundumsatz; beim {over} nicht mehr."),
        'n4': (f"Bezahlt wird der Widerspruch. Gewinnt immer der Stärkere, genügt ein Reflex: Er gewinnt {pc(hits(grown['always'], 'day', 'night'))} seiner Angriffe, und das eingepflanzte Neuron stirbt aus. "
               f"Sagt ein zusätzlicher Sinn Stärke mal Tag, jagen die Reflexe von selbst auch nachts, mit {n(rate(grown['ready'], 'night', 1), 0)} Bissen, und das Neuron bringt nichts. "
               "Lügt der Sinn für Stärke, bringt es ebenfalls nichts."),
        'n5': (f"Die Evolution findet dieses Neuron nicht. Es braucht fünf Gewichte der Größe 3 bis 4, eine Mutation verschiebt ein Gewicht um etwa 0,3, und solange das Neuron den Reflex nicht überstimmen kann, kostet es nur. "
               f"Auch {word(len(long))} Läufe über {n(long[0]['T'], 0)} Ticks, mehr als {n(gens // 100 * 100, 0)} Generationen, haben es nicht gefunden; dann sind die Reflexe so fest, dass ein Neuron dieser Größe sie nicht mehr überstimmt. "
               "Das begrenzt auch die Antwort oben: Dass Gehirne nicht wachsen, zeigt noch nicht, dass sie sich nicht lohnen würden."),
        'n_note': (f"Gemessen mit brains/night.js: {word(len(NS))} Seeds je Variante über {n(T, 0)} Ticks, dann fünf Tage zu {n(200, 0)} Ticks nach dem Einpflanzen. Die Rohdaten liegen in {{night}}. "
                   "Die Vergleiche im Bild: das Neuron nicht angeschlossen, immer gewinnt der Stärkere, der zusätzliche Sinn, der lügende Sinn. Dunkle Streifen sind Nächte."),
    }

E = html.escape
REPO = 'https://github.com/frnkptrln/feldwesen/blob/main/brains/'
def block(lang, inner):
    return f'<div data-lang="{lang}"' + (' hidden' if lang == 'de' else '') + f'>{inner}</div>'
def both(fn):
    return ''.join(block(lang, fn(text(lang))) for lang in ('en', 'de'))
def note(t):
    return E(t['note']).replace('{runs}', f'<a href="{REPO}runs.jsonl">runs.jsonl</a>').replace('{control}', f'<a href="{REPO}control.jsonl">control.jsonl</a>').replace('{cost}', f'<a href="{REPO}cost.jsonl">cost.jsonl</a>')
NIGHT_LINK = f'<a href="{REPO}night.jsonl">night.jsonl</a>'
legend = ''.join(f'<span><i style="background:{c}"></i><span data-de="{de}">{en}</span></span>'
                 for en, de, c in [('Alone', 'Allein', '#8f9a86'), ('Touch', 'Berühren', '#caacff'), ('Eat', 'Fressen', '#dcf980')])
legend += '<span><i class="dash"></i><span data-de="Neutrales Merkmal">Neutral trait</span></span>'
results = (both(lambda t: f"<h2>{E(t['h2'])}</h2><p>{E(t['p1'])}</p><p>{E(t['p2'])}</p>")
           + '<div class="rgrid"><div><div class="rchart"><svg id="rsvg" role="img" '
             'aria-label="Mean brain size over time in the three worlds, with the expectation for a neutral trait" '
             'data-de-aria-label="Mittlere Gehirngröße über die Zeit in den drei Welten, dazu die Erwartung für ein neutrales Merkmal"></svg></div>'
           + f'<div class="legend">{legend}</div></div><div>' + both(lambda t: f"<p>{E(t['p3'])}</p><p>{E(t['p3b'])}</p>") + '</div></div>'
           + both(lambda t: f"<p>{E(t['p4'])}</p><p>{E(t['p5'])}</p>")
           + both(lambda t: f'<p class="note">{note(t)}</p>')
           + both(lambda t: f'<h2 class="next">{E(t["n_h2"])}</h2><p>{E(t["n1"])} <a href="#culture" data-world="tagnacht">{E(t["watch"])}</a></p>')
           + '<div class="rgrid"><div><div class="rchart"><svg id="nsvg" role="img" '
             'aria-label="Share of the carriers of the planted neuron and their descendants over five days, in eight runs, with four comparisons that stay near zero" '
             'data-de-aria-label="Anteil der Träger des eingepflanzten Neurons und ihrer Nachkommen über fünf Tage, in acht Läufen, dazu vier Vergleiche, die nahe null bleiben"></svg></div>'
             '<div class="legend"><span><i style="background:#dcf980"></i><span data-de="Träger des Neurons und ihre Nachkommen: acht Läufe und ihr Mittel">Carriers of the neuron and their descendants: eight runs and their mean</span></span>'
             '<span><i style="background:#8f9a86"></i><span data-de="Vier Vergleiche">Four comparisons</span></span></div></div><div>'
           + both(lambda t: f"<p>{E(t['n2'])}</p><p>{E(t['n3'])}</p>") + '</div></div>'
           + both(lambda t: f"<p>{E(t['n4'])}</p><p>{E(t['n5'])}</p>")
           + both(lambda t: f'<p class="note">{E(t["n_note"]).replace("{night}", NIGHT_LINK)}</p>'))

out = (page.replace('/*SIMSRC*/', simsrc).replace('<!--RESULTS-->', results).replace('/*RESDATA*/', json.dumps(data, separators=(',', ':')))
           .replace('<meta name="color-scheme" content="dark">', f'<meta name="color-scheme" content="dark">\n<meta name="build-sha256" content="{digest}">', 1))
assert '/*SIMSRC*/' not in out and '<!--RESULTS-->' not in out and '/*RESDATA*/' not in out
open(os.path.join(HERE, 'index.html'), 'w', encoding='utf-8').write(out)
print('brains/index.html', len(out), 'bytes, build', digest[:12])
