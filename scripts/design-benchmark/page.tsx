import { createRoot } from 'react-dom/client';
import '../../src/styles.css';
import { useStore } from '../../src/store/store';
import { SlideView } from '../../src/render/ElementView';
import { createDomMeasurer } from '../../src/render/measureLayout';
import { applyLayout, layoutSlide } from '../../src/model/layout/engine';
import { newDeckDesign, tokensOf } from '../../src/model/design';
import { buildPptx } from '../../src/export/pptx';
import { ASSETS, SAMPLES, autoSlide, deckOf, legacySlide } from './content';

// Renders every sample twice (auto layout, v1.3.1 defaults) with the app's own SlideView, one 1280×720 slide below the other.
await Promise.all(['400 20px NanumSquare', '700 20px NanumSquare', '800 20px NanumSquare'].map((f) => document.fonts.load(f, '가A')));
await document.fonts.ready;
const measurer = createDomMeasurer();
const tokens = tokensOf({ design: newDeckDesign() }); // what a new presentation looks like
const ctx = { measure: measurer.forFont(), assets: ASSETS, tokens };
const auto = applyLayout(deckOf(SAMPLES.map(autoSlide)), ctx);
const stable = applyLayout(auto, ctx) === auto; // laying out a finished deck again must change nothing
const issues = Object.fromEntries(auto.slides.map((s) => [s.id, layoutSlide(s, ctx).issues]));
const legacy = SAMPLES.map(legacySlide);
measurer.dispose();
useStore.setState({ deck: deckOf([...auto.slides, ...legacy]), assets: ASSETS });

const n = SAMPLES.length;
document.body.style.overflow = 'visible';
createRoot(document.getElementById('root')!).render(<>{[...auto.slides, ...legacy].map((s, i) => <SlideView key={s.id} slide={s} assets={ASSETS} index={i % n} total={n} />)}</>);

const rect = (r: DOMRect, o: DOMRect) => ({ x: r.x - o.x, y: r.y - o.y, w: r.width, h: r.height });
/** What is really on screen: ink boxes, text sizes. */
function inspect(id: string) {
  const dom = document.querySelector(`[data-slide-id="${id}"]`)!, o = dom.getBoundingClientRect();
  return [...dom.querySelectorAll<HTMLElement>('[data-el-id]')].map((el) => {
    const parts = [el, ...el.querySelectorAll<HTMLElement>('.img-caption')].map((x) => rect(x.getBoundingClientRect(), o));
    const x = Math.min(...parts.map((q) => q.x)), y = Math.min(...parts.map((q) => q.y));
    const box = { x, y, w: Math.max(...parts.map((q) => q.x + q.w)) - x, h: Math.max(...parts.map((q) => q.y + q.h)) - y };
    const sizes = [...new Set([...el.querySelectorAll('p, .math-block, .img-caption')].map((q) => parseFloat(getComputedStyle(q).fontSize)))];
    return { id: el.dataset.elId!, type: el.className, box, sizes };
  });
}
await new Promise((r) => setTimeout(r, 300));
await Promise.all([...document.images].map((i) => i.decode().catch(() => {})));
const pptx = [...new Uint8Array(await (await buildPptx(auto, ASSETS, document.getElementById('root')!)).arrayBuffer())];
Object.assign(window, { pptx, benchmark: {
  samples: SAMPLES.map(({ id, name, preset, expectOverflow }) => ({ id, name, preset, expectOverflow: !!expectOverflow })), stable, issues, tokens,
  slots: Object.fromEntries(auto.slides.flatMap((s) => s.elements.map((e) => [e.id, e.slot?.area]))),
  auto: Object.fromEntries(SAMPLES.map((s) => [s.id, inspect(s.id)])), legacy: Object.fromEntries(SAMPLES.map((s) => [s.id, inspect(`legacy-${s.id}`)])),
} });
