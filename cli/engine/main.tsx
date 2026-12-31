import { flushSync } from 'react-dom';
import { createRoot } from 'react-dom/client';
import '../../src/styles.css';
import { plainText } from '../../src/editor/docUtils';
import { PrintRoot } from '../../src/export/PrintRoot';
import { newPresentation } from '../../src/model/layout/slides';
import type { Asset, Deck } from '../../src/model/types';
import { createDomMeasurer } from '../../src/render/measureLayout';
import { setLayoutMeasurer } from '../../src/store/layout';
import { useStore } from '../../src/store/store';
import { checkDocuments, checkRendering, type Finding } from './checks';
import { describeLayouts } from './layouts';
import { runOps, type Op } from './ops';
import { Problem } from './problem';
import { publish } from './publish';

/**
 * What `mslides` runs in a hidden window (see cli/engine.cjs): the store, layout engine and renderer of the app, so a deck made
 * here is laid out and drawn exactly as the app does it. Nothing here reads or writes the app's saved data.
 */
const store = () => useStore.getState();
const pause = (ms: number) => new Promise<void>((r) => { setTimeout(r, ms); });

async function boot() {
  const measurer = createDomMeasurer();
  // Texts are measured before anything is drawn, so every font has to be there first.
  await Promise.all(['NanumSquare', 'Pretendard', 'Noto Serif KR'].flatMap((f) => [300, 400, 700, 800].map((w) => document.fonts.load(`${w} 24px '${f}'`, '가A'))));
  setLayoutMeasurer(measurer.forFont);
  createRoot(document.getElementById('root')!).render(<PrintRoot />);
  const style = document.createElement('style');
  style.textContent = 'html,body,#root{height:auto!important;overflow:visible!important;background:#fff!important}.print-root{position:static!important;left:auto!important}';
  document.head.append(style);
}

/** Draws every slide below the other, 1280×720 each. */
async function mount() {
  flushSync(() => useStore.setState({ exportMode: 'print' }));
  await pause(50);
  await document.fonts.ready;
  await Promise.all([...document.querySelectorAll<HTMLImageElement>('#print-root img')].map((i) => i.decode().catch(() => undefined)));
  await pause(50);
}

/** The deck as it goes into a file: plain JSON, without `undefined`. */
const snapshot = (): Deck => JSON.parse(JSON.stringify(store().deck));

function documents(): Finding[] { const out: Finding[] = [], { deck, assets } = store(); checkDocuments(deck, assets, out); return out; }
async function validate(): Promise<Finding[]> {
  await mount();
  const out = documents(), { deck, assets } = store();
  checkRendering(deck, assets, out);
  return out;
}

async function measurePictures(added: Record<string, Asset>, from: Record<string, string>) {
  for (const a of Object.values(added)) {
    const img = new Image();
    img.src = a.dataUrl;
    const ok = await img.decode().then(() => true, () => false);
    if (!ok) throw new Problem('bad-picture', `the picture ${from[a.id]} cannot be read`, 'Check that the file opens elsewhere, or convert it to PNG.');
    a.width = img.naturalWidth; a.height = img.naturalHeight;
    if (!a.width || !a.height) throw new Problem('bad-picture', `the picture ${from[a.id]} has no size`, 'Give the <svg> element width and height.');
  }
}

/** Findings that make a file worse than a mistake on a slide: nothing is written when an edit causes one. */
const BROKEN = ['duplicate-id', 'unknown-layout', 'bad-document', 'bad-table', 'missing-image', 'unknown-area'];
const sameFinding = (f: Finding) => [f.code, f.slide, f.el, f.message].join('|');

interface ApplyJob { ops: Op[]; assets: Record<string, Asset>; from: Record<string, string>; /** A new deck: the empty slide it starts with is dropped. */ fresh: boolean }
/** Runs all operations or throws. `before` is the deck as it was loaded: whatever is the same in both keeps the JSON of the file. */
async function apply({ ops, assets: added, from, fresh }: ApplyJob) {
  await measurePictures(added, from);
  const before = snapshot(), known = new Set(documents().map(sameFinding));
  useStore.setState({ assets: { ...store().assets, ...added } });
  const { names, aimed } = runOps(ops);
  if (fresh) {
    if (store().deck.slides.length < 2) throw new Problem('no-slides', 'a new deck needs at least one slide', 'Start with addSlide, layout "title".');
    store().commit((d) => {
      d.slides.splice(d.slides.findIndex((s) => s.id === before.slides[0].id), 1);
      const title = d.slides.find((s) => s.kind === 'title')?.elements.find((e) => e.slot?.area === 'title');
      if (title?.type === 'text') { d.titleElementId = title.id; if (!ops.some((o) => o.op === 'setDeck' && o.title)) d.title = plainText(title.doc as never).replace(/\s+/g, ' ').trim() || d.title; } else delete d.titleElementId;
    });
  }
  await mount();
  const deck = snapshot(), old = new Map(before.slides.map((s) => [s.id, JSON.stringify(s)]));
  const oldElements = new Map(before.slides.flatMap((s) => s.elements.map((e) => [e.id, JSON.stringify(e)])));
  const changed = deck.slides.filter((s) => old.get(s.id) !== JSON.stringify(s)).map((s) => s.id);
  // Free texts are as tall as their content; the app measures them when it draws them, a file made here has to say it.
  for (const e of deck.slides.filter((s) => changed.includes(s.id)).flatMap((s) => s.elements)) {
    if (e.type !== 'text' || e.slot || oldElements.get(e.id) === JSON.stringify(e)) continue;
    const node = document.querySelector<HTMLElement>(`#print-root [data-el-id="${CSS.escape(e.id)}"]`);
    if (node) e.h = node.offsetHeight;
  }
  // An edit reaches the slides it names, slides that are generated from them, and nothing else.
  const look = ops.some((o) => o.op === 'setDeck' && (o.fontFamily !== undefined || o.themeColor !== undefined));
  const stray = deck.slides.find((s) => changed.includes(s.id) && old.has(s.id) && !aimed.has(s.id) && s.kind !== 'subtitle' && s.kind !== 'references' && !look);
  if (stray) throw Object.assign(new Problem('stray-change', 'a slide would have changed although no operation names it', 'This looks like a fault of mslides. Please report it with the operations file.'), { slide: stray.id });
  const findings = (await validate()).filter((f) => changed.includes(f.slide!) || !known.has(sameFinding(f)));
  const broken = findings.find((f) => f.level === 'error' && BROKEN.includes(f.code) && !known.has(sameFinding(f)));
  if (broken) throw Object.assign(new Problem(broken.code, broken.message, broken.fix), { slide: broken.slide, el: broken.el });
  // Outside the changed slides only what this edit caused (a link that now leads nowhere) is news.
  const news = findings.filter((f) => changed.includes(f.slide!) || f.code === 'dead-link');
  return { before, deck, assets: added, names, changed, findings: news };
}

const calls = {
  layouts: () => describeLayouts(),
  validate: () => validate(),
  mount: () => mount(),
  publish: async () => { await mount(); return publish(store().deck, store().assets); },
  apply,
};
export type Calls = typeof calls;

const engine = {
  ready: boot(),
  load: (file: { deck: Deck; assets?: Record<string, Asset> } | null) => (file ? store().loadDeck(file.deck, file.assets ?? {}) : store().loadDeck(newPresentation(), {})),
  /** Answers with { value } or { problem }: an error thrown into the main process would lose everything but its text. */
  async call(name: keyof Calls, args: never) {
    try { return { value: await (calls[name] as (a: unknown) => unknown)(args) }; } catch (e) {
      const { message, stack } = e as Error;
      return { problem: e instanceof Problem ? { ...e, message } : { code: 'engine-failed', message, fix: 'Run "mslides validate <file>": the file may be broken. If it is not, report this.', stack } };
    }
  },
};
(window as unknown as { engine: typeof engine }).engine = engine;
