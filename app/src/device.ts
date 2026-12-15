// Is Jarvis running on the glasses (a small square 600 x 600 display) rather than a phone?
// Used to skip work that is too heavy for the glasses' small processor.

export const onGlasses: boolean = (() => {
  const {width, height} = window.screen;
  return width <= 700 && height <= 700 && Math.abs(width - height) < 80;
})();
