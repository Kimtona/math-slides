import { isDeadLink, linkedSlideId } from '../model/slideLink';
import { useStore } from '../store/store';

/** Opens a link in the editor: a slide of the presentation, or a web page outside the app. */
export function followHref(href: string) {
  const st = useStore.getState(), id = linkedSlideId(href);
  if (id === null) window.open(href, '_blank', 'noopener');
  else if (!isDeadLink(st.deck, href)) st.goToSlide(id);
}
