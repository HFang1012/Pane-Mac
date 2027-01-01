// The little line drawings on Hide's bar and beside your pointer while you draw. 24 × 24, drawn as Scrawl's are.
window.HIDE_ICONS = {
  box: '<rect x="3.5" y="6" width="17" height="12" rx="3"/>',
  oval: '<ellipse cx="12" cy="12" rx="8.8" ry="6.4"/>',
  brush: '<path d="M4 16.5C6 6 10.5 6 11 11.5s5 6 9-4" stroke-width="4.6"/>',
  eraser: '<path d="M7 20.5h13"/><path d="M3.8 15.2l9.4-9.4a2 2 0 0 1 2.8 0l3.2 3.2a2 2 0 0 1 0 2.8L11.6 19.4H8z"/><path d="M8.6 10.4l5 5"/>',
  peek: '<path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12z"/><circle cx="12" cy="12" r="3"/>',
  them: '<rect x="3" y="4.5" width="18" height="12" rx="3"/><path d="M8.5 20h7"/>',
  me: '<circle cx="12" cy="8" r="4"/><path d="M4.5 20c.8-4.2 3.7-6 7.5-6s6.7 1.8 7.5 6"/>',
  all: '<path d="M4.5 4.5l15 15"/><path d="M9.8 5.8A9.6 9.6 0 0 1 12 5.5C18 5.5 21.5 12 21.5 12a17 17 0 0 1-3 3.7"/><path d="M6.2 7.8A16.5 16.5 0 0 0 2.5 12S6 18.5 12 18.5a9 9 0 0 0 4-.9"/>',
  clear: '<path d="M4 7h16"/><path d="M9.5 7V4.5h5V7"/><path d="M6.2 7l.9 12.5h9.8L17.8 7"/><path d="M10 11v5"/><path d="M14 11v5"/>',
};
window.hideIcon = (id, size) => `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${window.HIDE_ICONS[id]}</svg>`;
