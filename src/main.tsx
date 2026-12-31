import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';
import { startAutosave, startNativeOpen, startSession } from './store/persistence';
import { deckFont } from './model/fonts';
import { useStore } from './store/store';
import { byItself, startFileWatch } from './store/fileWatch';
import { loadUserPrefs } from './store/userPrefs';
import { loadConfig, startConfigCommands } from './store/configFile';
import { setLayoutMeasurer } from './store/layout';
import { createDomMeasurer } from './render/measureLayout';
import { resumePendingCitations } from './citations/resolve';
import './styles.css';

if (window.native) document.body.classList.add('is-electron');
await loadConfig(); // config.txt creation defaults must be active before the first deck is created or restored
startConfigCommands();
await Promise.all([startSession(), loadUserPrefs()]); // user preferences are independent of the deck session
startAutosave();
// The layout engine measures real text, so the presentation's font has to be there first (bundled: a few ms).
// Fonts used later (another deck font, more glyphs) load on demand; then everything is measured once more.
const measurer = createDomMeasurer();
const family = deckFont(useStore.getState().deck.fontFamily);
await Promise.race([Promise.all([400, 700].map((w) => document.fonts.load(`${w} 24px '${family}'`, '가A').catch(() => []))), new Promise((r) => setTimeout(r, 2000))]);
setLayoutMeasurer(measurer.forFont);
byItself(() => useStore.getState().relayout()); // the deck was restored before measuring was possible
document.fonts.addEventListener('loadingdone', () => { measurer.clear(); byItself(() => useStore.getState().relayout()); });
void startNativeOpen().then(startFileWatch); // .mslides files the OS asked us to open (queued until now); then watch the file for changes by others
// Citations still loading when a presentation was saved resume when it is opened again.
useStore.subscribe((s, p) => { if (s.deck.id !== p.deck.id) resumePendingCitations(); });

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
