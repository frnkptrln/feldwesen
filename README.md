# Feldwesen

Cells leave chemical traces for others to follow. At a distance their paths look like a single current. Zoom in to see the cells that make it, or open a gap and watch what crosses.

[Enter the colony](https://frnkptrln.github.io/feldwesen/) · [Watch the film](https://frnkptrln.github.io/feldwesen/film/) · [Get the Apple Silicon edition](https://github.com/frnkptrln/feldwesen/releases)

![A violet loop of cells beside a turquoise current in Feldwesen.](film/cover.jpg)

## At the microscope

The browser edition opens with 8,500 founders from eight lineages and advances 96 steps before the first view. The browser opens in English. Choose **Deutsch** or open the [German edition](https://frnkptrln.github.io/feldwesen/?lang=de) to switch languages. The running colony and its controls keep their state. Scroll over a point to zoom in, drag the magnified view to pan, or click a cell and choose **Follow cell** to follow it. The colony’s score starts when the browser allows audio. If a gesture is needed, click or tap the colony or choose **Enable sound**. Choose **Mute sound** to mute it. The browser remembers this choice when local storage is available. Fluorescence shows sampled movements and chemical gradients. The cell outlines and inclusions are part of the rendering.

To compare two possible futures, choose **Start a paired cut** and click a populated area. The simulation copies the world and removes the same cells from both dishes. One keeps the chemical traces inside the cut and the other loses them. The graph counts the cells that return to the opening in each dish.

## Two editions

| | Browser | Apple Silicon |
| --- | --- | --- |
| Network per cell | 10 inputs, 8 hidden units, 5 outputs. 133 floating-point weights and biases | 16 inputs, hidden layers of 96 and 80, 8 outputs. 10,040 signed 8-bit weights and biases |
| Population | 8,500 founders, up to 18,000 live cells | 4,000 by default, with presets up to 400,000 |
| Shared environment | Regrowing food and four chemical channels | Regrowing food and three signed chemical channels |
| Distinct features | Paired cut, tracking one cell, sonification | GPU simulation, feeding and cutting with a brush |

The browser founders start with independently perturbed responses to food and signals. In both editions a dividing cell passes a mutated copy of its network to its offspring. There is no training phase. In the largest Metal culture, the cell networks occupy 4,016,000,000 bytes before fields, state and rendering buffers. Each step evaluates a cohort of networks. Every live cell moves and interacts with its surroundings on every step.

## Run and build

Open `index.html` directly in a modern browser. The complete browser simulation, its controls and its sound are contained in that file. The accompanying [film page](./film/) is separate.

To edit the browser edition, work in `web/`. Rebuild the single-file edition and run the simulation checks from the repository root. Python 3 and Node.js use only their standard libraries here.

```sh
python3 build.py
node tests/paired-cut.cjs
node tests/trails.cjs
node tests/sound-start.cjs
node tests/locale.cjs
```

The native edition uses Swift, AppKit and Metal. On an Apple Silicon Mac running macOS 13 or newer with Xcode Command Line Tools installed, use the included source launcher.

```sh
./native/Feldwesen-starten.command
```

To build the downloadable ZIP, run `./native/build-app.sh`. The bundled app is ad hoc signed and has no Apple notarization. The ZIP also contains the Swift and Metal sources. The [native guide](./native/LIESMICH.md) lists controls, memory use and self-test options.

## Where brains grow

[Open the variant](https://frnkptrln.github.io/feldwesen/brains/) · [Deutsch](https://frnkptrln.github.io/feldwesen/brains/?lang=de)

A smaller sibling of the colony asks one question: does a brain pay when the world is made of others? Every organism inherits the size of its network, from a pure reflex up to twelve hidden neurons, and every neuron costs energy. All founders start as reflexes. Four worlds can be chosen. Alone, the others share only the food. With touch, organisms sense, attract and repel each other. With eating, they can also bite strangers and take their energy. With day and night, everybody can bite everybody: by day the stronger one gets the bite, at night the weaker one. Click an organism to see its network.

The page reports the measured outcome. After 6,000 ticks brains are larger with touch and with eating than alone, in all four seeds. A drift control shows that chance is enough to explain it: neutral traits that ride on the same family trees, cost nothing and do nothing grow too, because the family trees are deeper where organisms meet. In eleven of the twelve runs brain size lies within the range of these traits (5th to 95th percentile), in the twelfth below all of them. None of these three worlds shows a sign that a brain pays.

In the fourth world a brain would pay: a single planted neuron that hunts at night spreads from one organism in fifty to 68% of the population within five days, and only where a weaker neighbour is food by day and a danger at night. Evolution does not find that neuron, not in two runs over 60,000 ticks either. So brains that do not grow are no proof that they would not pay.

The variant lives in `brains/`. Its simulation core, `brains/src/sim.js`, runs in the page and in Node. `brains/runs.jsonl` holds the twelve runs behind the page, `brains/control.jsonl` their drift control, `brains/cost.jsonl` the test with free neurons and `brains/night.jsonl` the runs with day and night. To rebuild the page, check it, and repeat a run, its control, a run with free neurons or one with day and night:

```sh
python3 brains/build.py
node tests/brains.cjs
node brains/measure.js beruehren 1 6000
node brains/control.js beruehren 1 6000
node brains/control.js fressen 1 6000 0
node brains/night.js night 1 6000
```

## Publishing

The website is served from the root of `gh-pages`. For a web release, advance that branch to the reviewed `main` commit in GitHub. The public-site check compares the browser edition, the variant under `brains/`, the film page, poster and video with the deployed files. The Mac release uses the version in `native/Info.plist`.
