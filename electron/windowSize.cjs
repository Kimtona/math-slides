/**
 * The size of the window. Below the smallest size the names in the toolbar wrap, and the title runs into its buttons: measured with long
 * titles and file names, the toolbar needs 1080 px (tests/window-size.mjs measures it again). The publishing window needs 600 px of height.
 * The smallest size leaves some room for other fonts. It is never larger than the screen without menu bar and Dock: every usual resolution of
 * a MacBook Air has more, except the one with the largest text (1024 px wide), where the window takes the whole width.
 */
const MIN = { width: 1120, height: 640 }, FIRST = { width: 1440, height: 900 };
const windowSize = (screen) => ({
  width: Math.min(FIRST.width, screen.width), height: Math.min(FIRST.height, screen.height),
  minWidth: Math.min(MIN.width, screen.width), minHeight: Math.min(MIN.height, screen.height),
});
module.exports = { windowSize, MIN };
