const layers = [];

// The newest layer owns the keyboard, so Escape closes only the dialog on top.
export function pushLayer(layer) {
  if (!layers.length) {
    // Fill the gap left by the scrollbar, so the page behind does not jump sideways
    const scrollbarWidth = window.innerWidth - document.documentElement.clientWidth;
    document.documentElement.style.overflow = 'hidden';
    document.body.style.paddingRight = scrollbarWidth ? `${scrollbarWidth}px` : '';
  }
  layers.push(layer);
  return () => {
    const index = layers.indexOf(layer);
    if (index >= 0) layers.splice(index, 1);
    if (!layers.length) {
      document.documentElement.style.overflow = '';
      document.body.style.paddingRight = '';
    }
  };
}

export function isTopLayer(layer) {
  return layers[layers.length - 1] === layer;
}
