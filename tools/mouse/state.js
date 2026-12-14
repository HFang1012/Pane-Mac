// Which of your five pointers to show, from what the Mac's own pointer looks like and what the button is doing.
// Nothing here touches the Mac, so it can be tried on its own.
//
//   normal   the arrow
//   select   the pointing hand, over links and buttons
//   text     the I-beam
//   drag     the grabbing hands, dragged files, and anything you pull along with the button down
//   resize   the two-way arrows on edges and corners, turned to match
//   special  anything else (crosshairs, magnifiers, an app's own brush): the Mac's own pointer shows for these
const STATES = ['normal', 'select', 'text', 'drag', 'resize'];

// Degrees each kind of edge turns the resize picture, which is drawn lying flat.
const ANGLES = { 'resize-ew': 0, 'resize-ns': 90, 'resize-nwse': 45, 'resize-nesw': -45 };
const BADGES = { copy: 'copy', link: 'link', no: 'no' };
const PULL = 6; // px with the button down before a press counts as a drag

function fromCursor(cursor) {
  if (cursor in ANGLES) return { state: 'resize', angle: ANGLES[cursor], badge: null };
  if (cursor in BADGES) return { state: 'drag', angle: 0, badge: BADGES[cursor] };
  if (cursor === 'grab' || cursor === 'grabbing') return { state: 'drag', angle: 0, badge: null };
  if (cursor === 'hand') return { state: 'select', angle: 0, badge: null };
  if (cursor === 'text') return { state: 'text', angle: 0, badge: null };
  if (cursor === 'vtext') return { state: 'text', angle: 90, badge: null };
  if (cursor === 'arrow') return { state: 'normal', angle: 0, badge: null };
  return { state: 'special', angle: 0, badge: null };
}

class Brain {
  constructor() { this.press = null; }
  // One look at the pointer: { x, y, buttons, cursor }. Returns { state, angle, badge }.
  next({ x, y, buttons, cursor }) {
    const now = fromCursor(cursor);
    if (!(buttons & 1)) { this.press = null; return now; }
    this.press ||= { x, y, at: now, pulled: false };
    const p = this.press;
    if (now.state === 'special') return now;
    // Many apps go back to the arrow halfway through these, so what you pressed on holds until you let go.
    if (p.at.state === 'resize') return now.state === 'resize' ? now : p.at;
    if (p.at.state === 'text') return now.state === 'drag' ? now : p.at;
    if (now.state === 'drag' || now.state === 'resize') return now;
    if (!p.pulled && Math.hypot(x - p.x, y - p.y) > PULL) p.pulled = true;
    return p.pulled ? { state: 'drag', angle: 0, badge: null } : now;
  }
}

module.exports = { STATES, Brain, fromCursor, PULL };
