import { fullCitation, shortCitation } from '../../src/citations/format';
import { plainText } from '../../src/editor/docUtils';
import { addCaptionTo, lineBox, newEmoji, newLine, newShape, newText, shapeTextStyle, uid } from '../../src/model/defaults';
import { isSlideFont } from '../../src/model/fonts';
import { areaNames, findArea, isSlotted, LAYOUT_PRESETS, layoutRoot } from '../../src/model/layout/presets';
import { newLayoutSlide, newLayoutThanksSlide, newLayoutTitleSlide, newLayoutTocSlide } from '../../src/model/layout/slides';
import { linkedSlideId, slideHref } from '../../src/model/slideLink';
import { isManagedText } from '../../src/model/structure';
import { deleteCol, deleteRow, insertCol, insertRow, newTable, type TableEdit } from '../../src/model/table';
import type { Deck, ImageCrop, ImageElement, LayoutId, PMNode, ShapeKind, Slide, SlideElement, TableElement, TextElement } from '../../src/model/types';
import { accepts } from '../../src/model/layout/drop';
import { useStore } from '../../src/store/store';
import { Problem } from './problem';

/**
 * The operations of an operations file. The command line has already checked the fields, turned Markdown into documents and
 * pictures into assets; here they run through the app's own store, so layout, part slides and references follow as in the editor.
 */
export interface Block { doc?: PMNode; image?: string; table?: { rows: PMNode[][]; header?: boolean }; caption?: string; link?: string; crop?: ImageCrop }
/** The fields are checked in cli/lib/ops.mjs. */
export type Op = { op: string } & Record<string, any>;

const store = () => useStore.getState();
const fail = (code: string, message: string, fix: string): never => { throw new Problem(code, message, fix); };
const GENERATED = 'Change what it is made from: the numbered list of the contents slide (part slides) or setCitations (References).';
const SHOW = 'Run "mslides show <file> <slide>" to see the ids and texts of a slide.';

const slideOf = (d: Deck, id: string): Slide => d.slides.find((s) => s.id === id) ?? fail('unknown-slide', `there is no slide ${id}`, 'Run "mslides outline <file>" for the slide ids. An earlier operation may have deleted it.');
function elementOf(d: Deck, id: string): { slide: Slide; el: SlideElement } {
  for (const slide of d.slides) for (const el of slide.elements) if (el.id === id) return { slide, el };
  return fail('unknown-element', `there is no element ${id}`, `${SHOW} An earlier operation may have deleted it.`);
}
const tableOf = (d: Deck, id: string): { slide: Slide; el: TableElement } => {
  const { slide, el } = elementOf(d, id);
  return el.type === 'table' ? { slide, el } : fail('wrong-element', `${id} is not a table but ${el.type}`, SHOW);
};

const listItems = (doc: PMNode): PMNode[] => (doc.content ?? []).flatMap((n) => (n.type === 'orderedList' ? n.content ?? [] : []));
/** The list of a contents slide. A line that keeps its words, or else its place, keeps its part slide. */
function tocDoc(doc: PMNode, before?: PMNode): PMNode {
  const items = listItems(doc);
  if (!items.length || items.length !== (doc.content ?? []).reduce((n, c) => n + (c.type === 'orderedList' ? c.content?.length ?? 0 : 1), 0)) fail('bad-contents', 'the body of a contents slide is one numbered list and nothing else', 'Write it as "1. First part\\n2. Second part".');
  const old = before ? listItems(before) : [], text = (n: PMNode) => plainText(n as never).trim(), left = new Set(old.keys());
  const ids: (string | undefined)[] = items.map((it) => { const i = [...left].find((k) => text(old[k]) === text(it)); if (i === undefined) return undefined; left.delete(i); return old[i].attrs?.sectionId; });
  items.forEach((_, i) => { if (!ids[i] && left.has(i)) { ids[i] = old[i].attrs?.sectionId; left.delete(i); } });
  return { type: 'doc', content: [{ type: 'orderedList', attrs: { start: 1 }, content: items.map((it, i) => ({ ...it, attrs: { ...it.attrs, sectionId: ids[i] ?? uid() } })) }] };
}

/** Replaces words inside the runs of a text, so their formatting stays. Returns how often `find` was there. */
function replaceIn(node: PMNode, find: string, text: string): number {
  let n = 0;
  if (node.type === 'text' && node.text) { n = node.text.split(find).length - 1; if (n) node.text = node.text.split(find).join(text); }
  if (node.content) { node.content.forEach((c) => { n += replaceIn(c, find, text); }); if (n) node.content = node.content.filter((c) => c.type !== 'text' || c.text); }
  return n;
}

export function runOps(ops: Op[]): { names: Record<string, string>; aimed: Set<string> } {
  const names: Record<string, string> = {}, aimed = new Set<string>();
  let last: string | undefined; // the slide added just before
  const partNames = () => store().deck.sections?.forEach((s, i) => { if (s.subtitleSlideId) names[`$part-${i + 1}`] = s.subtitleSlideId; });
  partNames();
  // Known from the start, so links can point to slides that come later.
  for (const o of ops) if (o.op === 'addSlide' && o.name) { if (names[`$${o.name}`]) fail('duplicate-name', `the name "${o.name}" is used twice`, 'Give every new slide its own name; part-1, part-2 … are taken by the part slides.'); names[`$${o.name}`] = uid(); }
  const ref = (x: string): string => (x.startsWith('$') ? names[x] ?? fail('unknown-name', `no slide has the name ${x}`, `Names there are: ${Object.keys(names).join(', ') || 'none'}. A name comes from "name" of an addSlide in the same file; $part-N from the list of the contents slide, once that slide was added.`) : x);
  const href = (h: string) => { const id = linkedSlideId(h); return id?.startsWith('$') ? slideHref(ref(id)) : h; };
  const linked = (n: PMNode): PMNode => ({
    ...n,
    ...(n.marks ? { marks: n.marks.map((m) => (m.attrs?.href ? { ...m, attrs: { ...m.attrs, href: href(m.attrs.href) } } : m)) } : {}),
    ...(n.content ? { content: n.content.map(linked) } : {}),
  });
  const commit = (fn: (d: Deck) => void) => store().commit((d) => fn(d as Deck));
  const captioned = <T extends SlideElement>(el: T, caption: string | undefined): T => { if (caption) { addCaptionTo(el); el.caption = caption; } return el; };
  const picture = (id: string, w: number): ImageElement => { const a = store().assets[id]; return { id: uid(), type: 'image', assetId: id, x: 64, y: 200, w, h: Math.round((w * a.height) / a.width) }; };

  const block = (b: Block, area: string, order: number): SlideElement => {
    const slot = { area, order };
    if (!b.doc && !accepts(area, { type: b.image ? 'image' : 'table' })) fail('wrong-area', `the area "${area}" holds text only`, 'Put pictures and tables into media, body, a, b or c, depending on the layout.');
    if (b.doc) return captioned({ ...newText(64, 200, { w: 1152, doc: linked(b.doc) }), slot }, b.caption);
    if (b.image) return captioned({ ...picture(b.image, 480), slot, ...(b.crop ? { crop: b.crop } : {}), ...(b.link ? { link: href(b.link) } : {}) }, b.caption);
    const t = b.table ?? fail('bad-block', 'a block is text, a picture or a table', 'Give it "md", "image" or "table".');
    return captioned({ ...newTable(640, 360, { rows: t.rows.length, cols: t.rows[0].length }), rows: t.rows.map((r) => r.map((c) => ({ doc: linked(c) }))), headerRow: t.header ?? true, slot }, b.caption);
  };
  /** A freely placed element: position and content are given, the rest are the app's defaults. */
  const free = (e: Record<string, any>): SlideElement => {
    const { type, x, y, w, h, doc, caption, md: _md, ...rest } = e;
    const made = ((): SlideElement => {
      switch (type) {
        case 'text': { const { style, ...more } = rest; return { ...newText(x, y, { w, doc: linked(doc), style }), ...more }; }
        case 'shape': {
          const { textStyle, ...more } = rest, made = newShape(e.shape as ShapeKind, x, y, w, h);
          if (textStyle) { made.textStyle = { ...shapeTextStyle(made), ...textStyle }; if (textStyle.fontSize) delete made.autoFit; } // a size set by hand stays
          return { ...made, ...more, ...(doc ? { doc: linked(doc) } : {}) } as SlideElement;
        }
        case 'line': return { ...newLine(e.x1, e.y1, e.x2, e.y2), ...rest, ...lineBox({ x1: e.x1, y1: e.y1, x2: e.x2, y2: e.y2 }) };
        case 'emoji': return { ...newEmoji(e.emoji, 0, 0, w ?? undefined), x, y };
        default: { const { image, link, ...more } = rest, p = picture(image, w ?? 480); return { ...p, x, y, h: h ?? p.h, ...more, ...(link ? { link: href(link) } : {}) }; }
      }
    })();
    return captioned(made, caption);
  };
  const needArea = (s: Slide, area: string) => { if (!findArea(layoutRoot(s), area)) fail('unknown-area', layoutRoot(s) ? `the layout ${s.layout!.preset} has no area "${area}"` : 'this slide has no areas', layoutRoot(s) ? `Its areas are ${areaNames(layoutRoot(s)).join(', ')}.` : 'Use addElement with a position, or setLayout first.'); };
  const citation = (c: string) => { const id = c.startsWith('arxiv:') ? c : `arxiv:${c}`; return store().deck.citations?.[id] ? id : fail('unknown-citation', `the paper ${c} is not in the deck`, 'Add it with addCitation before this operation.'); };
  const aim = (id: string) => { const s = slideOf(store().deck, ref(id)); aimed.add(s.id); return s.id; };
  const aimAt = (el: string) => { aimed.add(elementOf(store().deck, el).slide.id); return el; };
  const editTable = (el: string, edit: (t: TableElement) => TableEdit, fill?: (rows: TableElement['rows']) => void) => {
    aimAt(el);
    commit((d) => { const t = tableOf(d, el).el, r = JSON.parse(JSON.stringify(edit(JSON.parse(JSON.stringify(t))))) as TableEdit; fill?.(r.rows); Object.assign(t, r); });
  };

  const run = (o: Op) => {
    switch (o.op) {
      case 'setDeck':
        if (o.fontFamily !== undefined && !isSlideFont(o.fontFamily)) fail('bad-value', `there is no font ${o.fontFamily}`, 'Use NanumSquare, Pretendard or Noto Serif KR.');
        return commit((d) => { if (o.title) d.title = o.title; if (o.themeColor) d.themeColor = o.themeColor; if (o.fontFamily) d.fontFamily = o.fontFamily; });
      case 'addCitation': {
        const id = `arxiv:${o.arxiv}`, meta = { title: o.title, authors: o.authors, year: o.year };
        return commit((d) => { (d.citations ??= {})[id] = { id, type: 'arxiv', sourceId: o.arxiv, url: `https://arxiv.org/abs/${o.arxiv}`, status: 'ok', ...meta, shortCitation: shortCitation(meta), fullCitation: fullCitation(meta, o.arxiv) }; });
      }
      case 'addSlide': {
        const preset = (o.layout ?? 'content') as LayoutId;
        if (!Object.hasOwn(LAYOUT_PRESETS, preset)) fail('unknown-layout', `there is no layout "${preset}"`, `Use one of ${Object.keys(LAYOUT_PRESETS).join(', ')}.`);
        const made = preset === 'toc' ? newLayoutTocSlide() : preset === 'finish' ? newLayoutThanksSlide() : preset === 'title' ? newLayoutTitleSlide().slide : newLayoutSlide(preset);
        const list = made.elements.find((e): e is TextElement => e.type === 'text' && e.role === 'toc');
        if (preset === 'toc' && store().deck.slides.some((s) => s.kind === 'toc')) fail('second-contents', 'the deck already has a contents slide', 'Change its list with setText.');
        const s: Slide = { ...made, elements: [], ...(o.name ? { id: ref(`$${o.name}`) } : {}) };
        for (const [area, blocks] of Object.entries((o.areas ?? {}) as Record<string, Block[]>)) {
          needArea(s, area);
          if (list && area === 'body') { if (blocks.length !== 1 || !blocks[0].doc) fail('bad-contents', 'the body of a contents slide is one numbered list', 'Write it as "1. First part\\n2. Second part".'); s.elements.push({ ...list, doc: tocDoc(linked(blocks[0].doc!)) }); }
          else blocks.forEach((b, i) => s.elements.push(block(b, area, i)));
        }
        if (list && !s.elements.some((e) => e.id === list.id)) fail('bad-contents', 'a contents slide needs its numbered list', 'Give the area "body": "1. First part\\n2. Second part".');
        for (const e of o.elements ?? []) s.elements.push(free(e));
        if (o.notes) s.notes = o.notes;
        if (o.citations) s.citations = o.citations.map(citation);
        if (o.ratios) s.layout = { ...s.layout!, ratios: o.ratios };
        const after = o.after ? ref(o.after) : preset === 'finish' ? undefined : last;
        commit((d) => {
          let at = d.slides.length;
          if (after) at = d.slides.indexOf(slideOf(d, after)) + 1;
          else while (at && ['references', 'thanks'].includes(d.slides[at - 1].kind ?? '')) at--;
          d.slides.splice(at, 0, s);
        });
        last = s.id;
        return partNames();
      }
      case 'setText':
        aimAt(o.el);
        commit((d) => {
          const { el } = elementOf(d, o.el);
          if (el.type !== 'text' && el.type !== 'shape') return fail('wrong-element', `${o.el} is ${el.type === 'image' ? 'a picture' : el.type}, not a text`, el.type === 'table' ? 'Use setCell with row and col, or replaceText.' : SHOW);
          if (isManagedText(el)) fail('generated-text', `${o.el} is generated text`, GENERATED);
          el.doc = el.type === 'text' && el.role === 'toc' ? tocDoc(linked(o.doc), JSON.parse(JSON.stringify(el.doc))) : linked(o.doc);
        });
        return partNames(); // the list of the contents slide may have changed
      case 'replaceText':
        aimAt(o.el);
        return commit((d) => {
          const { el } = elementOf(d, o.el);
          if (isManagedText(el as TextElement)) fail('generated-text', `${o.el} is generated text`, GENERATED);
          const docs = el.type === 'table' ? el.rows.flat().map((c) => c.doc) : (el.type === 'text' || el.type === 'shape') && el.doc ? [el.doc] : fail('wrong-element', `${o.el} has no text (${el.type})`, SHOW);
          const n = docs.reduce((sum, doc) => sum + replaceIn(doc, o.find, o.with), 0);
          if (!n) fail('text-not-found', `"${o.find}" is not in ${o.el}`, 'Search for a shorter part: words with different formatting are separate pieces, and equations are not searched. Or use setText.');
          if (n > 1 && !o.all) fail('text-ambiguous', `"${o.find}" is ${n} times in ${o.el}`, 'Search for a longer part, or set "all": true to replace every one.');
        });
      case 'setCell':
        aimAt(o.el);
        return commit((d) => {
          const cell = tableOf(d, o.el).el.rows[o.row]?.[o.col] ?? fail('unknown-cell', `${o.el} has no cell row ${o.row}, col ${o.col}`, 'Rows and columns count from 0; row 0 is the header row.');
          if (cell.covered) fail('covered-cell', `cell row ${o.row}, col ${o.col} is covered by a merged cell`, 'Set the first (upper left) cell of the merged block.');
          cell.doc = linked(o.doc);
        });
      case 'insertRow': case 'insertColumn': {
        const row = o.op === 'insertRow', { el } = tableOf(store().deck, o.el), size = row ? el.cols.length : el.rows.length, most = row ? el.rows.length : el.cols.length;
        if (o.at > most || (row && el.headerRow && o.at === 0)) fail('bad-value', `there is no place ${o.at} in this table`, `"at" is ${row && el.headerRow ? 1 : 0} to ${most} here${row && el.headerRow ? ' (the header row stays first)' : ''}.`);
        if (o.cells.length !== size) fail('bad-value', `${o.cells.length} cells for ${size} ${row ? 'columns' : 'rows'}`, `Give "cells" ${size} texts; "" is an empty cell.`);
        return editTable(o.el, (t) => (row ? insertRow(t, o.at) : insertCol(t, o.at)), (rows) => (o.cells as PMNode[]).forEach((doc, i) => { const c = row ? rows[o.at][i] : rows[i][o.at]; if (!c.covered) c.doc = linked(doc); }));
      }
      case 'deleteRow': case 'deleteColumn': {
        const row = o.op === 'deleteRow', { el } = tableOf(store().deck, o.el), size = row ? el.rows.length : el.cols.length;
        if (o.at >= size) fail('bad-value', `there is no ${row ? 'row' : 'column'} ${o.at}`, `"at" is 0 to ${size - 1} here.`);
        if (size === 1) fail('last-one', `the last ${row ? 'row' : 'column'} cannot be deleted`, 'Delete the table with deleteElement.');
        return editTable(o.el, (t) => (row ? deleteRow(t, o.at) : deleteCol(t, o.at)));
      }
      case 'setImage':
        aimAt(o.el);
        return commit((d) => {
          const { el } = elementOf(d, o.el);
          if (el.type !== 'image') return fail('wrong-element', `${o.el} is not a picture but ${el.type}`, SHOW);
          el.assetId = o.image; delete el.crop;
          el.h = picture(o.image, el.w).h; // the proportions of the new picture; a layout then fits it into its area
        });
      case 'setCaption':
        aimAt(o.el);
        return commit((d) => {
          const { el } = elementOf(d, o.el);
          if (isManagedText(el as TextElement) || (el as TextElement).role === 'toc') fail('wrong-element', `${o.el} cannot have a caption`, 'Captions belong to pictures, tables and ordinary texts.');
          if (!o.caption) { delete el.caption; delete el.captionSize; } else { if (el.caption === undefined) addCaptionTo(el); el.caption = o.caption; }
        });
      case 'addBlock': {
        const id = aim(o.slide);
        return commit((d) => { const s = slideOf(d, id); needArea(s, o.area); if (s.kind === 'subtitle' || s.kind === 'references') fail('generated-slide', 'this slide is generated', GENERATED); s.elements.push(block(o.block, o.area, 1 + Math.max(-1, ...s.elements.filter((e) => e.slot?.area === o.area).map((e) => e.slot!.order)))); });
      }
      case 'addElement': { const id = aim(o.slide); return commit((d) => { slideOf(d, id).elements.push(free(o.element)); }); }
      case 'updateElement':
        aimAt(o.el);
        return commit((d) => {
          const { slide, el } = elementOf(d, o.el);
          for (const [k, v] of Object.entries(o.set as Record<string, unknown>)) {
            if (isSlotted(slide, el) && ['x', 'y', 'w', 'h'].includes(k)) fail('placed-by-layout', `${o.el} is placed by the layout: its ${k} cannot be set`, 'Take another layout (setLayout) or other proportions (setRatios).');
            if (v === null && k !== 'fill' && k !== 'stroke') delete (el as unknown as Record<string, unknown>)[k];
            else if (k === 'textStyle' && el.type === 'shape') { el.textStyle = { ...shapeTextStyle(el), ...(v as object) }; if ((v as { fontSize?: number }).fontSize) delete el.autoFit; } else if (k === 'style' || k === 'textStyle') (el as unknown as Record<string, unknown>)[k] = { ...((el as unknown as Record<string, object>)[k] ?? {}), ...(v as object) };
            else (el as unknown as Record<string, unknown>)[k] = k === 'link' ? href(v as string) : v;
          }
          if (el.type === 'line') Object.assign(el, lineBox(el));
        });
      case 'deleteElement':
        aimAt(o.el);
        return commit((d) => { const { slide, el } = elementOf(d, o.el); if (isManagedText(el as TextElement)) fail('generated-text', `${o.el} is generated text`, GENERATED); if ((el as TextElement).role === 'toc') fail('bad-contents', 'this list makes the part slides', 'Delete the contents slide with deleteSlide instead.'); slide.elements.splice(slide.elements.indexOf(el), 1); });
      case 'setNotes': { const id = aim(o.slide); return commit((d) => { slideOf(d, id).notes = o.notes; }); }
      case 'setCitations': { const id = aim(o.slide), ids = o.citations.map(citation); return commit((d) => { const s = slideOf(d, id); if (ids.length) s.citations = ids; else delete s.citations; }); }
      case 'setLayout': {
        const id = aim(o.slide), s = slideOf(store().deck, id);
        if (!Object.hasOwn(LAYOUT_PRESETS, o.layout)) fail('unknown-layout', `there is no layout "${o.layout}"`, `Use one of ${Object.keys(LAYOUT_PRESETS).join(', ')}.`);
        if (s.kind === 'subtitle' || s.kind === 'references') fail('generated-slide', 'the layout of a generated slide cannot be changed', GENERATED);
        if ((o.layout === 'toc') !== (s.kind === 'toc') || (o.layout === 'finish') !== (s.kind === 'thanks')) fail('wrong-layout', 'contents and closing slides cannot be made out of other slides, or the other way round', 'Add a new slide with addSlide and delete this one.');
        return store().setLayout(o.layout, id);
      }
      case 'setCompact': { const id = aim(o.slide); if (!slideOf(store().deck, id).layout) fail('no-layout', 'only slides with a layout can be compact', 'Set the text sizes with updateElement, or setLayout first.'); return store().setCompact(o.on !== false, id); }
      case 'splitSlide': { const id = aim(o.slide), n = store().deck.slides.length; store().splitSlide(id); if (store().deck.slides.length === n) fail('cannot-split', 'this slide cannot be split', 'Everything fits already, or it is one table, picture or paragraph: shorten it, or make two slides yourself.'); return undefined; }
      case 'setRatios': {
        const id = aim(o.slide);
        return commit((d) => { const l = slideOf(d, id).layout ?? fail('no-layout', 'only slides with a layout have ratios', 'Use setLayout first.'); if (o.ratios) l.ratios = { ...l.ratios, ...o.ratios }; else delete l.ratios; });
      }
      case 'moveSlide': {
        const id = aim(o.slide), after = o.after ? ref(o.after) : null;
        if (after === id) fail('bad-value', 'a slide cannot follow itself', 'Give "after" another slide.');
        return commit((d) => { const s = slideOf(d, id); d.slides.splice(d.slides.indexOf(s), 1); d.slides.splice(after ? d.slides.indexOf(slideOf(d, after)) + 1 : 0, 0, JSON.parse(JSON.stringify(s))); });
      }
      case 'deleteSlide': {
        const id = aim(o.slide), s = slideOf(store().deck, id);
        if (s.kind === 'subtitle' || s.kind === 'references') fail('generated-slide', 'this slide is generated', GENERATED);
        if (store().deck.slides.length === 1) fail('last-one', 'the last slide cannot be deleted', 'Add another slide first.');
        if (last === id) last = undefined;
        return commit((d) => { d.slides.splice(d.slides.indexOf(slideOf(d, id)), 1); });
      }
      default: return fail('unknown-operation', `there is no operation "${o.op}"`, 'See the operations in the format document (mslides docs format).');
    }
  };
  ops.forEach((o, i) => { try { run(o); } catch (e) {
    const p = e instanceof Problem ? e : new Problem('operation-failed', (e as Error).message, 'This looks like a fault of mslides. Leave this operation out and report it.');
    const at = o.el && store().deck.slides.find((s) => s.elements.some((x) => x.id === o.el))?.id;
    throw Object.assign(p, { op: i + 1, operation: o.op, ...(o.slide || at ? { slide: names[o.slide] ?? o.slide ?? at } : {}), ...(o.el ? { el: o.el } : {}) });
  } });
  return { names, aimed };
}
