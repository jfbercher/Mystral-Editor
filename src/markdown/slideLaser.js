/**
 * A laser pointer for a projected deck, with a trail that fades.
 *
 * A real laser can only point. This one leaves a trail for a second or two,
 * which is what lets a speaker underline a line, circle a term in a formula,
 * or draw an arrow between two boxes, and then have the mark go away by
 * itself rather than needing to be erased. The idea is GoodNotes'.
 *
 * ## Why the trail is redrawn rather than faded in place
 *
 * The usual way to fade a canvas is to paint a translucent rectangle over it
 * each frame. It is cheap, and it is wrong here: the head of the stroke is
 * dimmed along with its tail, so a circle drawn in half a second comes out
 * grey all round instead of bright where the hand is. The points are
 * therefore kept with the time they were made, and every frame the canvas is
 * cleared and each segment drawn with the opacity its own age calls for.
 * A circle closes while its start is still visible, which is the whole point
 * of the feature. A second and a half of trail at sixty frames is some ninety
 * points -- nothing to redraw.
 *
 * ## Screen coordinates, deliberately
 *
 * A slide is laid out at its nominal size and scaled to the pane, so a point
 * inside it is not where the mouse says it is. None of that matters: a mark
 * lasts a second and the deck does not scroll under it, so the pointer's own
 * screen coordinates are both simpler and exactly right. The canvas is fixed
 * to the viewport, above everything, and transparent to the mouse.
 */

/** Red, and the width of a thick pen, unless the deck says otherwise. */
const DEFAULTS = { color: "#ff3b30", width: 10, fade: 1500, key: "Shift", glow: 1.6 };

/** The keys that may be held to draw. Named as `KeyboardEvent.key` reports them. */
const HOLD_KEYS = ["Shift", "Alt", "Control", "Meta"];

/**
 * A colour as three numbers, whatever CSS spelling it was written in.
 *
 * The glow is a gradient, and a gradient needs a colour per stop rather than
 * one opacity for the whole shape -- so "red", "#f00" and "rgb(255 0 0)" all
 * have to become something alpha can be appended to. The canvas itself does
 * the parsing: assigning to `fillStyle` normalises whatever it understands,
 * and reading it back gives a form with numbers in it.
 */
function rgbOf(ctx, colour) {
  try {
    ctx.fillStyle = colour;
    const normalised = String(ctx.fillStyle);
    if (normalised.startsWith("#")) {
      const hex = normalised.slice(1);
      const full = hex.length === 3 ? [...hex].map((c) => c + c).join("") : hex;
      return [0, 2, 4].map((i) => parseInt(full.slice(i, i + 2), 16));
    }
    const numbers = normalised.match(/[\d.]+/g);
    if (numbers?.length >= 3) return numbers.slice(0, 3).map(Number);
  } catch {
    // An unparsable colour falls back to the default red below.
  }
  return [255, 59, 48];
}

/**
 * How many shades a fading stroke is drawn in.
 *
 * Not one per point, which was the first attempt and is what made the trail
 * look like a string of beads: each segment drawn on its own leaves a round
 * cap where the next one starts, and two translucent caps on top of each
 * other are twice as opaque as either. Drawn in bands, a run of points of
 * much the same age is one path stroked once, so the joints inside it cost
 * nothing; only the handful of boundaries between bands overlap, and they
 * are one segment each. Ten is well under what the eye reads as a gradient.
 */
const BANDS = 10;

export function createLaser(preview, getSettings) {
  let on = false;
  let canvas = null;
  let ctx = null;
  let frame = 0;
  let head = null;
  let drawing = false;
  let heldKey = false;
  /** One array per stroke, so two strokes are never joined by a line. */
  let strokes = [];

  const options = () => {
    const s = getSettings?.() ?? {};
    const width = Number(s.laserWidth);
    const fade = Number(s.laserFade);
    const key = String(s.laserKey ?? "").trim();
    // The halo, as a multiple of the dot's own radius. Zero is an answer and
    // not a missing one -- it asks for a bare dot -- so it is read apart from
    // the others, which take the default when they are not positive.
    const glow = Number(s.laserGlow);
    return {
      colour: s.laserColor || DEFAULTS.color,
      width: width > 0 ? width : DEFAULTS.width,
      fade: fade > 0 ? fade : DEFAULTS.fade,
      // A key held draws, as the button does. Which is not a luxury: a laptop
      // trackpad has a button one cannot comfortably hold down while moving,
      // and a presenter remote has no pointer at all.
      hold: HOLD_KEYS.find((k) => k.toLowerCase() === key.toLowerCase()) ?? DEFAULTS.key,
      glow: Number.isFinite(glow) && glow >= 0 ? glow : DEFAULTS.glow,
    };
  };

  const resize = () => {
    if (!canvas) return;
    // Capped: a 4x display would quadruple the pixels for a dot and a line.
    const dpr = Math.min(3, window.devicePixelRatio || 1);
    canvas.width = Math.round(window.innerWidth * dpr);
    canvas.height = Math.round(window.innerHeight * dpr);
    canvas.style.width = `${window.innerWidth}px`;
    canvas.style.height = `${window.innerHeight}px`;
    ctx = canvas.getContext("2d");
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  };

  const ensureCanvas = () => {
    if (canvas?.isConnected) return canvas;
    canvas = document.createElement("canvas");
    canvas.className = "slide-laser";
    // Fixed, so the pane scrolling under it changes nothing; transparent to
    // the mouse, so the deck still receives what the pointer does.
    canvas.style.cssText = "position:fixed;inset:0;pointer-events:none;z-index:2147483000";
    preview.appendChild(canvas);
    resize();
    return canvas;
  };

  const sample = (ev) => {
    const stroke = strokes[strokes.length - 1];
    if (!stroke) return;
    // Coalesced events: a fast gesture reports one point per frame, and the
    // ones the browser held back are what keep a quick circle round rather
    // than hexagonal.
    const points = ev.getCoalescedEvents?.() ?? [ev];
    const now = performance.now();
    for (const p of points) stroke.push({ x: p.clientX, y: p.clientY, t: now });
  };

  /** Begin a stroke at wherever the pointer is; nothing is drawn until it moves. */
  const startStroke = () => {
    if (drawing) return;
    drawing = true;
    strokes.push([]);
    const stroke = strokes[strokes.length - 1];
    if (head) stroke.push({ x: head.x, y: head.y, t: performance.now() });
  };

  const endStroke = () => {
    drawing = false;
  };

  const onMove = (ev) => {
    head = { x: ev.clientX, y: ev.clientY };
    if (drawing) sample(ev);
  };

  const onDown = (ev) => {
    if (ev.button !== 0) return;
    // Without this, dragging on a trackpad selects the text under the pointer
    // instead of drawing: the gesture is the same one, and the page claims it
    // first. `user-select: none` below says the same thing to the styles.
    ev.preventDefault();
    head = { x: ev.clientX, y: ev.clientY };
    startStroke();
    sample(ev);
  };

  const onUp = () => {
    // The key may still be held: a button released under it does not end the
    // stroke, and neither does the reverse.
    if (!heldKey) endStroke();
  };

  const onHoldDown = (ev) => {
    if (ev.key !== options().hold) return;
    heldKey = true;
    startStroke();
  };

  const onHoldUp = (ev) => {
    if (ev.key !== options().hold) return;
    heldKey = false;
    endStroke();
  };

  /** A window losing focus never sends the key's release. */
  const onBlur = () => {
    heldKey = false;
    endStroke();
  };

  const onLeave = () => {
    head = null;
    endStroke();
    heldKey = false;
  };

  /**
   * One stroke, in bands of age.
   *
   * The polyline is smoothed through the midpoints of its segments: a hand
   * moving quickly reports a point every frame and a dozen points around a
   * circle, which drawn straight comes out as a polygon. Each quadratic
   * passes through the midpoints with the sampled point as its control,
   * which is the usual way of inking a gesture and costs nothing here.
   */
  const drawStroke = (stroke, now, width, fade) => {
    if (stroke.length < 2) return;
    const leftOf = (p) => Math.max(0, 1 - (now - p.t) / fade);
    const bandOf = (p) => Math.min(BANDS - 1, Math.max(0, Math.round(leftOf(p) * (BANDS - 1))));

    const run = (from, to, band) => {
      if (to - from < 1) return;
      // Round only at the two ends of the stroke. Between two bands the runs
      // share their boundary point, and two round caps on the same spot are
      // the bead this was meant to be rid of; butt caps meet there exactly,
      // the curves having the same tangent.
      ctx.lineCap = from === 0 || to === stroke.length - 1 ? "round" : "butt";
      const left = band / (BANDS - 1);
      // Squared, so a mark stays legible for most of its life and then goes
      // quickly, rather than hanging about as a grey smear.
      ctx.globalAlpha = left * left;
      ctx.lineWidth = width * (0.35 + 0.65 * left);
      ctx.beginPath();
      ctx.moveTo(stroke[from].x, stroke[from].y);
      for (let i = from + 1; i < to; i++) {
        const mid = { x: (stroke[i].x + stroke[i + 1].x) / 2, y: (stroke[i].y + stroke[i + 1].y) / 2 };
        ctx.quadraticCurveTo(stroke[i].x, stroke[i].y, mid.x, mid.y);
      }
      ctx.lineTo(stroke[to].x, stroke[to].y);
      ctx.stroke();
    };

    let start = 0;
    let band = bandOf(stroke[0]);
    for (let i = 1; i < stroke.length; i++) {
      const here = bandOf(stroke[i]);
      if (here === band) continue;
      // The run ends on this point rather than before it, so the next run
      // starting there leaves no gap between the two.
      run(start, i, band);
      start = i;
      band = here;
    }
    run(start, stroke.length - 1, band);
  };

  const drawHead = (colour, width, glowFactor) => {
    if (!head) return;
    const [r, g, b] = rgbOf(ctx, colour);
    const radius = width * 1.6;
    const halo = radius * glowFactor;
    if (halo > 0) {
      const glow = ctx.createRadialGradient(head.x, head.y, 0, head.x, head.y, halo);
      glow.addColorStop(0, `rgba(${r},${g},${b},0.55)`);
      glow.addColorStop(1, `rgba(${r},${g},${b},0)`);
      ctx.fillStyle = glow;
      ctx.beginPath();
      ctx.arc(head.x, head.y, halo, 0, Math.PI * 2);
      ctx.fill();
    }

    ctx.fillStyle = `rgb(${r},${g},${b})`;
    ctx.beginPath();
    ctx.arc(head.x, head.y, radius * 0.55, 0, Math.PI * 2);
    ctx.fill();

    // A laser dot reads as white in the middle, whatever its colour.
    ctx.fillStyle = "rgba(255,255,255,0.85)";
    ctx.beginPath();
    ctx.arc(head.x, head.y, radius * 0.22, 0, Math.PI * 2);
    ctx.fill();
  };

  const tick = () => {
    frame = 0;
    if (!on || !ctx) return;
    const { colour, width, fade, glow } = options();
    const now = performance.now();

    ctx.clearRect(0, 0, window.innerWidth, window.innerHeight);
    strokes = strokes.map((stroke) => stroke.filter((p) => now - p.t < fade)).filter((stroke) => stroke.length > 0);

    ctx.lineJoin = "round";
    ctx.strokeStyle = colour;
    for (const stroke of strokes) drawStroke(stroke, now, width, fade);

    ctx.globalAlpha = 1;
    drawHead(colour, width, glow);
    frame = requestAnimationFrame(tick);
  };

  const listen = (add) => {
    const fn = add ? "addEventListener" : "removeEventListener";
    preview[fn]("pointermove", onMove);
    preview[fn]("pointerdown", onDown);
    preview[fn]("pointerleave", onLeave);
    // On the window as well: a button released outside the pane never sends
    // its "up" to the pane, and the stroke would go on following the mouse.
    window[fn]("pointerup", onUp);
    window[fn]("resize", resize);
    document[fn]("fullscreenchange", resize);
    // The held key, on the window: the deck's own handler is not involved,
    // so nothing it does to the arrows or the space bar is disturbed.
    window[fn]("keydown", onHoldDown);
    window[fn]("keyup", onHoldUp);
    window[fn]("blur", onBlur);
  };

  const turnOn = () => {
    if (on) return;
    on = true;
    ensureCanvas();
    resize();
    strokes = [];
    head = null;
    drawing = false;
    listen(true);
    // One pointer on screen, not two.
    preview.style.cursor = "none";
    // And a drag draws rather than selecting. Important, not as a style
    // preference but because the pane is full of text and the browser's own
    // reading of a drag over text wins otherwise.
    preview.style.setProperty("user-select", "none", "important");
    preview.style.setProperty("-webkit-user-select", "none", "important");
    if (!frame) frame = requestAnimationFrame(tick);
  };

  const turnOff = () => {
    if (!on) return;
    on = false;
    listen(false);
    if (frame) cancelAnimationFrame(frame);
    frame = 0;
    strokes = [];
    head = null;
    drawing = false;
    heldKey = false;
    preview.style.cursor = "";
    preview.style.removeProperty("user-select");
    preview.style.removeProperty("-webkit-user-select");
    canvas?.remove();
    canvas = null;
    ctx = null;
  };

  return {
    isOn: () => on,
    toggle: () => (on ? turnOff() : turnOn()),
    off: turnOff,
    destroy: turnOff,
  };
}
