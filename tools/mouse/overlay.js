// One of these covers each display, clicks passing straight through it, and draws your pointer where the mouse is.
const spot = document.getElementById('spot');
const player = new PointerPlayer(spot);
let newest = 0;

scrawl.on('look', async ({ key, looks, scale, shake }) => {
  const turn = ++newest;
  player.shakes = shake;
  player.setScale(scale);
  const loaded = await player.setLooks(looks);
  if (turn === newest) scrawl.send('mouse:ready', key, loaded); // what loaded; the Mac's own pointer stands in for the rest
});
scrawl.on('at', (x, y, down, state, angle, badge, on) => {
  const was = spot.classList.contains('on');
  player.moveTo(x, y);
  if (state) player.show(state, angle, badge);
  if (down !== player.pressed) player.press(down);
  if (on && !was) player.settle();
  if (on !== was) spot.classList.toggle('on', on);
});
// Pane asks now and then whether this layer is still drawing. If it isn't, the Mac's pointer comes back.
scrawl.on('ping', () => requestAnimationFrame(() => scrawl.send('mouse:alive')));
