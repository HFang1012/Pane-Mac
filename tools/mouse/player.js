// Draws a pointer: your five pictures, the one for now showing, at a spot that follows the mouse. The layer over
// your screen and the editor both use it, so what you see while editing is what you get.
//
//   pivot   sits on the mouse; leans, squeezes and grows around the spot that clicks
//   aim     turned to match an edge (resize) or sideways text
//   art     moved off the mouse by x and y, and filtered, so a shadow falls down whichever way the picture's turned
//   turn    the picture's own rotation, spin and flips
//   media   the <img> or <video>
(() => {
  const box = (parent, extra = '') => {
    const el = parent.appendChild(document.createElement('div'));
    el.style.cssText = `position:absolute;left:0;top:0;width:0;height:0;${extra}`;
    return el;
  };
  const BADGE = {
    copy: ['#34B44A', '<path d="M8 4.2v7.6M4.2 8h7.6" stroke="#FFF" stroke-width="2.2" stroke-linecap="round"/>'],
    link: ['#3B82F6', '<path d="M5.2 10.8 10.6 5.4M6.6 5.2h4.2v4.2" stroke="#FFF" stroke-width="1.9" fill="none" stroke-linecap="round" stroke-linejoin="round"/>'],
    no: ['#E5484D', '<path d="M5 5l6 6M11 5l-6 6" stroke="#FFF" stroke-width="2.2" stroke-linecap="round"/>'],
  };
  const calm = matchMedia('(prefers-reduced-motion: reduce)');

  class PointerPlayer {
    constructor(root) {
      this.pivot = box(root, 'will-change:transform;');
      this.parts = new Map(); // state -> { look, aim, art, turn, media, key }
      this.badgeEl = box(this.pivot, 'display:none;width:16px;height:16px;left:12px;top:14px;');
      this.state = null;
      this.angle = 0;
      this.badge = null;
      this.scale = 1; // every picture's size, together
      this.shakes = false; // shake the mouse and it grows
      this.moving = true; // false holds it still, for editing
      this.target = { x: 0, y: 0 };
      this.at = null;
      this.pressed = false;
      this.pressedAt = 0;
      this.frame = 0;
      this.still();
    }
    still() {
      this.velocity = this.lean = this.leanSpeed = this.sizeSpeed = this.spinAngle = 0;
      this.size = 1;
      this.turns = []; // when the mouse last changed direction, for shaking
      this.run = 0;
      this.grownUntil = 0;
    }

    // looks: { normal: { url, kind, s } | null, … }. Resolves to { state: did it load } once every picture has.
    async setLooks(looks) {
      const loads = [];
      for (const [st, p] of this.parts) if (!looks[st]) { p.aim.remove(); this.parts.delete(st); }
      for (const [st, look] of Object.entries(looks)) {
        if (!look) continue;
        let p = this.parts.get(st);
        const key = `${look.kind} ${look.url}`;
        if (!p || p.key !== key) {
          p?.aim.remove();
          const aim = box(this.pivot), art = box(aim), turn = box(art);
          const video = look.kind === 'video';
          const media = document.createElement(video ? 'video' : 'img');
          media.style.cssText = 'position:absolute;max-width:none;object-fit:fill;pointer-events:none';
          media.draggable = false;
          if (video) Object.assign(media, { muted: true, loop: true, autoplay: true, playsInline: true });
          p = { aim, art, turn, media, key };
          p.ready = new Promise((done) => {
            media.addEventListener(video ? 'loadeddata' : 'load', () => done(true), { once: true });
            media.addEventListener('error', () => done(false), { once: true });
          });
          media.src = look.url;
          turn.append(media);
          this.parts.set(st, p);
        }
        p.look = look;
        loads.push(p.ready.then((ok) => [st, ok]));
        this.dress(p);
      }
      this.pivot.append(this.badgeEl); // over the pictures
      this.show(this.state, this.angle, this.badge);
      this.wake();
      return Object.fromEntries(await Promise.all(loads));
    }
    dress({ look: { s }, media, art }) {
      const k = this.scale;
      Object.assign(media.style, {
        width: `${s.width * k}px`, height: `${s.height * k}px`, left: `${(-s.width * k) / 2}px`, top: `${(-s.height * k) / 2}px`,
        borderRadius: `${s.radius / 2}%`, imageRendering: s.pixelated ? 'pixelated' : 'auto',
      });
      const f = [];
      if (s.hue) f.push(`hue-rotate(${s.hue}deg)`);
      if (s.saturation !== 100) f.push(`saturate(${s.saturation}%)`);
      if (s.brightness !== 100) f.push(`brightness(${s.brightness}%)`);
      if (s.outline) {
        // Each shadow shadows the ones before it too, so eight short steps add up to an even outline.
        const step = (s.outline * k) / 2.414;
        for (let i = 0; i < 8; i++) f.push(`drop-shadow(${(Math.cos((i * Math.PI) / 4) * step).toFixed(3)}px ${(Math.sin((i * Math.PI) / 4) * step).toFixed(3)}px 0 #fff)`);
      }
      if (s.shadow) { const d = s.shadow / 100; f.push(`drop-shadow(0 ${(1 + 5 * d).toFixed(1)}px ${(1 + 7 * d).toFixed(1)}px rgba(0,0,0,${(0.15 + 0.4 * d).toFixed(2)}))`); }
      art.style.filter = f.join(' ');
      art.style.opacity = s.opacity / 100;
      art.style.transform = `translate(${s.x * k}px, ${s.y * k}px)`;
    }
    setScale(k) { if (k === this.scale) return; this.scale = k; for (const p of this.parts.values()) this.dress(p); this.wake(); }

    show(state, angle = 0, badge = null) {
      if (state !== this.state) this.spinAngle = 0;
      this.state = state;
      this.angle = angle;
      for (const [st, p] of this.parts) {
        p.aim.style.visibility = st === state ? '' : 'hidden';
        p.aim.style.transform = st === state && angle && p.look.s.turn ? `rotate(${angle}deg)` : '';
      }
      if (badge !== this.badge) {
        this.badge = badge;
        this.badgeEl.style.display = BADGE[badge] ? '' : 'none';
        if (BADGE[badge]) this.badgeEl.innerHTML = `<svg width="18" height="18" viewBox="0 0 16 16" style="display:block;overflow:visible"><circle cx="8" cy="8" r="7.5" fill="${BADGE[badge][0]}" stroke="#FFF" stroke-width="1.6"/>${BADGE[badge][1]}</svg>`;
      }
      this.wake();
    }
    moveTo(x, y) {
      if (this.shakes) this.feel(x - this.target.x);
      this.target = { x, y };
      this.at ||= { x, y };
      this.wake();
    }
    // Shaking: the mouse turns back on itself four times, quickly, going a fair way each time.
    feel(dx) {
      if (!dx) return;
      const now = performance.now();
      if (this.run && Math.sign(dx) !== Math.sign(this.run)) {
        if (Math.abs(this.run) > 50) this.turns = [...this.turns.filter((t) => now - t < 700), now];
        this.run = 0;
        if (this.turns.length >= 4) this.grownUntil = now + 650;
      }
      this.run += dx;
    }
    press(down) { if (down) this.pressedAt = performance.now(); this.pressed = down; this.wake(); }
    // Straight onto the mouse, with no motion left over.
    settle() { this.at = { ...this.target }; this.still(); this.pressed = false; this.wake(); }

    wake() { if (this.frame) return; this.last = 0; this.frame = requestAnimationFrame((t) => this.step(t)); }
    stop() { cancelAnimationFrame(this.frame); this.frame = 0; }
    step(time) {
      this.frame = 0;
      const p = this.parts.get(this.state);
      if (!p || !this.at) return;
      const s = p.look.s;
      const dt = this.last ? Math.min((time - this.last) / 1000, 0.05) : 1 / 120;
      this.last = time;
      const before = this.at.x;
      const tau = this.moving ? (s.delay / 100) * 0.3 : 0;
      const follow = tau > 0.001 ? 1 - Math.exp(-dt / tau) : 1;
      this.at.x += (this.target.x - this.at.x) * follow;
      this.at.y += (this.target.y - this.at.y) * follow;
      this.velocity += ((this.at.x - before) / dt - this.velocity) * (1 - Math.exp(-dt / 0.05));

      const lively = this.moving && !calm.matches;
      const leanTo = lively ? Math.max(-1, Math.min(1, this.velocity / 1600)) * 60 * (s.lean / 100) : 0;
      const now = performance.now();
      // A click shorter than this still plays its squeeze.
      const held = this.pressed || now - this.pressedAt < 70;
      const grown = now < this.grownUntil;
      const sizeTo = (this.moving && held ? 1 - s.squeeze / 100 : 1) * (grown ? 3 : 1);
      // Small fixed steps keep the springs steady on slow frames.
      for (let left = dt; left > 0; left -= 0.004) {
        const h = Math.min(left, 0.004);
        this.leanSpeed += ((leanTo - this.lean) * 320 - this.leanSpeed * 22) * h;
        this.lean += this.leanSpeed * h;
        this.sizeSpeed += ((sizeTo - this.size) * 900 - this.sizeSpeed * 36) * h;
        this.size += this.sizeSpeed * h;
      }
      const spinning = lively && s.spin !== 0;
      this.spinAngle = spinning ? (this.spinAngle + s.spin * dt) % 360 : 0;

      const done = Math.abs(this.target.x - this.at.x) < 0.05 && Math.abs(this.target.y - this.at.y) < 0.05
        && Math.abs(this.velocity) < 1 && Math.abs(this.lean - leanTo) < 0.02 && Math.abs(this.leanSpeed) < 0.05
        && Math.abs(this.size - sizeTo) < 0.0005 && Math.abs(this.sizeSpeed) < 0.005 && held === this.pressed && !grown;
      if (done) { this.at = { ...this.target }; this.lean = leanTo; this.size = sizeTo; }
      this.pivot.style.transform = `translate3d(${this.at.x}px, ${this.at.y}px, 0) rotate(${this.lean}deg) scale(${this.size})`;
      p.turn.style.transform = `rotate(${s.rotation + this.spinAngle}deg) scale(${s.flipX ? -1 : 1}, ${s.flipY ? -1 : 1})`;
      if (!done || spinning) this.frame = requestAnimationFrame((t) => this.step(t));
    }
  }
  window.PointerPlayer = PointerPlayer;
})();
