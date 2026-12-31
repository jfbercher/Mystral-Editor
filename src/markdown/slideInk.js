/**
 * Ink on a projected slide: what the speaker adds with a pen, in front of the
 * class.
 *
 * The laser is this feature's older brother and answers half of it already --
 * the same pointer events, the same place in the projection. It does not
 * answer the other half, and its own documentation says why: it works in
 * screen coordinates because a mark that lives a second and a half does not
 * need to know where it sits on the slide. Ink does. It has to survive a
 * tablet being turned, a different projector, the deck being read again
 * tomorrow, and one day a printed PDF.
 *
 * ## Nominal coordinates, through the box itself
 *
 * So a stroke is stored in the coordinates of the nominal slide -- the
 * 1280x720 box the deck is laid out in -- and never in pixels of a screen.
 * The conversion is not computed from the scale, which would have to be read,
 * trusted and kept in step: the layer is an `svg` *inside* the slide box, its
 * `viewBox` is the box's own unscaled size, and a pointer is placed by the
 * ratio of its position within the layer's rectangle. Whatever the deck does
 * with scale, padding or borders, the two agree by construction.
 *
 * ## An svg rather than a canvas
 *
 * A canvas would have to be repainted at every scale, would print as a
 * blurred image, and would need a serializer written for it. The svg is
 * scaled with the slide because it is inside it, prints as vector, and its
 * path data *is* the stored form -- the step that saves ink to a file, later,
 * has nothing to convert. The layer does not take pointer events: the strokes
 * are drawn from a listener on the pane, so the tap zones underneath keep
 * working.
 *
 * ## Who draws
 *
 * The pen draws, the finger navigates. `pointerType` separates them with no
 * setting to explain, and palm rejection comes free with it -- a palm is a
 * touch. A mouse draws only when the annotation mode is on, since on a desktop
 * a click means "next slide" and has meant that forever. The laser keeps the
 * pointer when it is on: two trails from one hand would be nobody's intent.
 *
 * Nothing here is saved. Strokes live in the slides they were drawn on, which
 * is enough to annotate a lecture and walk out; the companion file, the slide
 * identity it needs, and the annotated PDF are the steps after this one.
 */

import { fitStroke, curvesToPath } from "./inkFit.js";

/** Red, and a line a little thicker than the prose, unless the deck says otherwise. */
const DEFAULTS = {
  color: "#e03131",
  width: 4,
  pen: true,
  touch: false,
  margin: 0.05,
  fit: 0.6,
  palmSize: 90,
  // What the palette offers. Six colours that stay legible on a white slide
  // and on a dark one, and three weights of line: a thin one for annotating
  // a formula, the deck's own for ordinary writing, a thick one for circling
  // something from the back of a room.
  palette: ["#e03131", "#1971c2", "#2f9e44", "#f08c00", "#212529", "#f8f9fa"],
  widths: [2, 4, 9],
  // How wide the eraser bites, in pixels of the nominal slide. Generous on
  // purpose: a tip is one pixel across and a stroke one means to remove is
  // rarely hit dead centre.
  eraser: 14,
};

/**
 * How wide a contact has to be before it is a hand rather than a hand's
 * intention.
 *
 * Measured on an iPad: a fingertip reports some 63x63, a resting palm 125x125
 * or 146x146, a pen tip 1x1. Ninety sits in the gap, far from both. It
 * matters most in the annotation mode, where touches are allowed to draw --
 * without this, a palm laid on the glass wrote a stroke of its own, which is
 * visible in the logs of this investigation and was missed for two days.
 */

const SVG_NS = "http://www.w3.org/2000/svg";

/** Curves per path element. Small enough that re-parsing one is nothing. */
const SEGMENT_CAP = 64;

/** The smallest movement worth a curve, in pixels of the nominal slide. */
const STEP = 2;

/**
 * How much of each sample is believed, against what was already drawn.
 *
 * A pen reports more often than a hand moves, and the difference is noise:
 * a tenth of a pixel of tremor at the tip, and the sensor's own rounding.
 * Keeping only the samples that travel a whole step removes most of them --
 * and quantizes the direction, since the point kept is whichever sample
 * happened to cross the line first, so the stroke wanders either side of the
 * line the hand drew. Pulling each sample a fraction of the way instead
 * hears all of them and follows none exactly.
 *
 * 0.45 is a quarter of a frame of lag at 120Hz, which no hand feels, and it
 * halves the tremor. `slides.ink.smooth: 1` writes the samples as they come.
 */
const SMOOTH = 0.45;

/**
 * A path's coordinates, moved.
 *
 * Every command this module writes -- M, Q, L -- takes absolute pairs, so
 * the numbers alternate x, y, x, y and the offset is added by counting. The
 * alternative was to leave a translation on the group and teach the file,
 * the export and the printer a new word; a stroke is its trajectory, and
 * moving it means moving the trajectory.
 */
export function shiftPath(d, dx, dy) {
  let even = true;
  return String(d ?? "").replace(/-?\d+(?:\.\d+)?/g, (n) => {
    const moved = Number(n) + (even ? dx : dy);
    even = !even;
    return String(Math.round(moved * 10) / 10);
  });
}

/**
 * The slide an event happened on.
 *
 * Not from the event's target alone. A captured pointer is retargeted to the
 * element that captured it, and a capture is not always released by the time
 * the pen comes back down -- the slide was then nowhere to be found, the
 * stroke was dropped, and writing came back only once the capture had lapsed.
 * Which is what lifting the pen between two letters felt like. So the point
 * itself is asked next, and the slide being projected last: in a projection
 * there is only ever one, and it is the one under the pen by construction.
 */
function chunkAt(preview, ev) {
  const fromTarget = ev.target?.closest?.("html-chunk");
  if (fromTarget) return fromTarget;
  const under = document.elementFromPoint?.(ev.clientX, ev.clientY);
  const fromPoint = under?.closest?.("html-chunk");
  if (fromPoint) return fromPoint;
  // Last, the slide being projected -- but only if the pen is really on it.
  // Beyond its edges lies the black around a projected slide, where a tap is
  // a tap and must stay one: ink written there would be clipped out of sight
  // and would still have eaten the click that turns the page.
  const current = preview.querySelector(":scope > html-chunk[data-slide-current]");
  const rect = current?.getBoundingClientRect();
  const inside = rect && ev.clientX >= rect.left && ev.clientX <= rect.right && ev.clientY >= rect.top && ev.clientY <= rect.bottom;
  return inside ? current : null;
}

/**
 * The curve joining one sample to the next, appended as the hand moves.
 *
 * Joining the samples with straight lines shows every one of them as a corner
 * on a slow stroke, and a pen reports a lot of samples. Each segment is a
 * quadratic whose control point is the previous sample and whose end is the
 * midpoint of the pair, which rounds the corners without inventing any curve
 * the hand did not make.
 *
 * Appended, and not recomputed. The first version rebuilt the whole path from
 * every sample on each move: fine for a circle drawn around a word, quadratic
 * in the length of the stroke, and a sentence written by hand on a tablet is
 * a long stroke -- the lag reported from an iPad grew with the line. The
 * committed part of the path never changes once written, so it is kept as a
 * string and only the live end is redrawn.
 *
 * That halved the cost and left the other half with the browser: writing `d`
 * has it parse the whole attribute again, and the attribute grows with the
 * stroke -- 64kB over three thousand samples, measured. So a stroke is drawn
 * in pieces, a new `path` starting where the last one ended every SEGMENT_CAP
 * curves. The pieces share one `g`, which carries the colour and the width
 * and is what undo takes away, so a stroke remains one thing to the hand
 * however many elements it is made of. Round caps make the joins invisible.
 */
/**
 * How fine a coordinate is written down.
 *
 * Tenths of a pixel of the nominal slide. Whole pixels were cheaper and
 * looked free -- a tenth of a pixel is below anything a hand means or an eye
 * sees -- but they were rounding away the smoothing's whole effect: on
 * segments two pixels long, half a pixel of rounding is fifteen degrees of
 * direction, which is more tremor than the filter removes. Measured on one
 * arc, going to tenths takes the mean turn per segment from 4.3 degrees to
 * 1.3 at `smooth: 0.1`, for seventeen per cent more file.
 */
const fine = (n) => Math.round(n * 10) / 10;

function segmentTo(previous, point) {
  return ` Q ${fine(previous.x)} ${fine(previous.y)} ${fine((previous.x + point.x) / 2)} ${fine((previous.y + point.y) / 2)}`;
}

/**
 * Whether a batch of mutations is nothing but ink.
 *
 * The slide view watches the pane for added and removed nodes, and a mutation
 * schedules a measure -- which lays every slide out and tests it for overflow.
 * Ink adds nodes as the hand moves: a layer on the first stroke, a group on
 * each one, a path every SEGMENT_CAP curves. Each of those booked a full
 * measure of the deck, due shortly after the pen left the glass, so writing a
 * word made the next letter wait for the whole deck to be measured again.
 * Measured on an iPad, which is what put us on this trail: the drawing itself
 * took three milliseconds, and the pause came after the lift.
 *
 * Ink changes nothing anyone else measures -- the layer is absolutely
 * positioned inside a slide and takes no space -- so a batch that is only ink
 * is a batch nobody needs to hear about.
 */
/**
 * The module's own furniture, which ink never touches.
 *
 * A control inside a slide -- a link, a cell's button -- may be written over,
 * since a hand crossing it is writing rather than aiming at it. These are
 * different: they are the palette and the switch that writing itself is made
 * of, and a tap on a colour always moves a little. Writing on them would make
 * them unusable with the very tool they are there to configure.
 */
const OWN_UI = ".slide-pen-btn, .slide-pen-palette, .ink-probe, .slide-pick-menu";

export function inkOnlyMutations(records) {
  // Everything this module hangs on the pane belongs here too, and badly
  // needed to: the debug panel rewrites its own text four times a second
  // inside the watched pane, and each rewrite booked a measure of the whole
  // deck -- an iPad reported 256 measures and three and a half seconds of
  // blocking layout in one session of writing, the instrument perturbing the
  // thing it was measuring. Unfolding the palette did the same, once, for
  // nothing: a drawer opening is not a document changing.
  const OURS = `svg.slide-ink, ${OWN_UI}`;
  const isInk = (node) => node instanceof Element && (node.matches?.(OURS) || Boolean(node.closest?.(OURS)));
  return records.every((record) => {
    if (record.target instanceof Element && record.target.closest?.(OURS)) return true;
    const touched = [...record.addedNodes, ...record.removedNodes];
    return touched.length > 0 && touched.every(isInk);
  });
}

export function createSlideInk(preview, getSettings, { blocked = () => false, onChange = null, onPicked = null, onOffer = null } = {}) {
  /** Strokes drawn on each slide, newest last, so that undo has a stack. */
  const strokes = new WeakMap();
  let drawing = null; // { layer, path, points, pointerId, chunk }
  let lastDrawEnd = 0;
  /**
   * When the pen was last in contact.
   *
   * While a pen is in use the other hand is resting, not tapping: a touch
   * then is a palm. Measured on an iPad, the palm landed one millisecond
   * before the pen -- so refusing it only once a stroke is running is too
   * late, the browser has already begun weighing a gesture and swallows the
   * pen's movements while it does. The bar of an A arrived as a pointerdown
   * and a pointerup 1.2s apart with nothing in between: a stroke of one
   * point, invisible. Within this window a touch is taken out of the
   * browser's hands as well as ours.
   */
  let lastPenAt = 0;
  const PALM_WINDOW_MS = 2000;
  /**
   * Whether this pen has ever reported pressure.
   *
   * An Apple Pencil does, and on a recent iPad it also hovers -- so for it,
   * no pressure means no contact, and a hovering pen must not draw even with
   * writing turned on. A stylus that reports nothing at all would, by that
   * same rule, never write. The question is therefore asked of the device
   * rather than guessed: once pressure has been seen, it is believed; until
   * then, a pen that moves while writing is on is a pen that is writing.
   */
  let sawPenPressure = false;
  /** Why the last contact was turned away, for the line that records it. */
  let lastRefusal = "refused";
  /** The eraser's own contact, while it lasts. */
  let erasing = null;
  /**
   * Erasing asked for by hand.
   *
   * A Surface pen has an eraser end and WebKit says so; an Apple Pencil has
   * none, and its double tap is a gesture the system keeps for native apps --
   * it never reaches a web page. So on the device where this matters most,
   * the only way to erase is to say so.
   */
  /**
   * One tool at a time: "none", "write", "erase" or "select".
   *
   * It used to be three independent switches, and the palette showed them as
   * such: writing, erasing and the laser could all wear their ring at once
   * while only the last one pressed did anything. Worse, the pen answered to
   * none of them -- it wrote whenever a deck allowed pens at all, so turning
   * writing off in the palette changed nothing for the hand holding one.
   * A panel that names four tools owes the hand exactly one in force.
   *
   * The tool governs the pen and the mouse. A finger navigates: on a tablet
   * it is the hand holding the thing, and tapping to move the deck on is
   * worth more than drawing with a thumb. `slides.ink.touch` gives the
   * finger the pen's rights on a machine that has no pen.
   */
  let tool = "none";
  /** { chunk, layer, frame, rect, groups } while something is picked out. */
  let picked = null;
  /** { kind, pointerId, from, origin } while the hand is drawing or moving it. */
  let dragging = null;
  /** The press that may become an offer to paste. */
  let offerTimer = 0;
  /** The pointer whose press made an offer, until it is lifted. */
  let offered = null;
  /** What the pen did, for the panel slides.inkDebug puts on a projection. */
  const stats = {
    down: 0,
    started: 0,
    orphans: 0,
    up: 0,
    cancel: 0,
    lost: 0,
    noSlide: 0,
    onWidget: 0,
    refused: 0,
    palms: 0,
    strayMoves: 0,
    rescued: 0,
    erased: 0,
    kinds: new Set(),
    events: [],
    log: [],
  };
  /**
   * The whole stream, as it arrives.
   *
   * Counters say how often something happened and never say what happened
   * between two letters, which is where this bug lives: a stroke drawn
   * straight after another is lost, the same stroke drawn after a pause is
   * fine. So every event is kept in order, with the pointer that carried it,
   * its pressure and its buttons, and the time since the first one. Runs of
   * movement are folded into a count, since a thousand of them say the same
   * thing as "x1000".
   *
   * d = down, m = move, u = up, X = cancel, L = lost capture, and after a
   * down, what became of it. The types are p for a pen, t for a touch, m for
   * a mouse.
   */
  const LOG_MAX = 80;
  let logStart = 0;
  const trace = (what, ev) => {
    const now = performance.now();
    if (!logStart) logStart = now;
    const at = Math.round(now - logStart);
    stats.events.push(`${what}${ev?.pointerType ? ":" + ev.pointerType[0] : ""}@${at}`);
    if (stats.events.length > 10) stats.events.shift();
  };

  const record = (letter, ev, tail = "") => {
    const now = performance.now();
    if (!logStart) logStart = now;
    const at = Math.round(now - logStart);
    const who = `${ev.pointerType?.[0] ?? "?"}#${ev.pointerId}`;
    if (letter === "m") {
      const last = stats.log[stats.log.length - 1];
      // One line for a run of movement, rather than a hundred.
      if (last && last.startsWith(`m ${who}`)) {
        const runs = /\u00d7(\d+)/.exec(last);
        const count = runs ? Number(runs[1]) + 1 : 2;
        stats.log[stats.log.length - 1] = `m ${who} \u00d7${count} ${pressureOf(ev)} @${at}`;
        return;
      }
    }
    stats.log.push(`${letter} ${who} ${pressureOf(ev)}${tail} @${at}`);
    if (stats.log.length > LOG_MAX) stats.log.shift();
  };

  /**
   * Pressure, buttons, and how wide the contact is.
   *
   * The last of the three is what tells a palm from a stylus when the system
   * calls both of them a touch: a hand covers tens of pixels, a tip two or
   * three. An iPad refused a contact as a palm at the very moment a bar was
   * being drawn, and nothing else in the event says which it was.
   */
  const pressureOf = (ev) => {
    const size = ev.width && ev.height ? ` ${Math.round(ev.width)}x${Math.round(ev.height)}` : "";
    return `${typeof ev.pressure === "number" ? ev.pressure.toFixed(2) : "?"}/${ev.buttons ?? "?"}${size}`;
  };

  /**
   * What the speaker picked in the palette, over what the deck asked for.
   *
   * It lasts as long as the editor is open and is never written anywhere: a
   * deck says what it wants its ink to look like, and a hand at the board
   * says what this one line should look like. The second is the passing one.
   */
  const chosen = { color: null, width: null };

  const settings = () => {
    const ink = getSettings()?.ink ?? {};
    const list = (value, fallback) => (Array.isArray(value) && value.length ? value : fallback);
    return {
      color: chosen.color || ink.color || DEFAULTS.color,
      width: chosen.width ?? (Number(ink.width) > 0 ? Number(ink.width) : DEFAULTS.width),
      pen: ink.pen !== false,
      // A finger acts only where the deck says the audience has no pen.
      touch: ink.touch === true,
      margin: Number.isFinite(Number(ink.margin)) ? Number(ink.margin) : DEFAULTS.margin,
      // How far the fitted line may stand from the drawn one, in pixels of
      // the nominal slide. Zero keeps the stroke exactly as it was drawn.
      fit: Number.isFinite(Number(ink.fit)) ? Math.max(0, Number(ink.fit)) : DEFAULTS.fit,
      palmSize: Number(ink.palmSize) > 0 ? Number(ink.palmSize) : DEFAULTS.palmSize,
      button: ink.button !== false,
      eraser: Number(ink.eraser) > 0 ? Number(ink.eraser) : DEFAULTS.eraser,
      // Clamped rather than refused. Zero cannot mean "no smoothing" -- in a
      // one-pole filter it means believing nothing of the sample, which would
      // pin the stroke to the point it started from -- but a deck that writes
      // it is asking for as smooth as it goes, and used to be given the
      // default instead, silently. No smoothing at all is `1`.
      smooth: Number.isFinite(Number(ink.smooth)) ? Math.min(1, Math.max(0.05, Number(ink.smooth))) : SMOOTH,
      palette: list(ink.palette, DEFAULTS.palette),
      widths: list(ink.widths, DEFAULTS.widths)
        .map(Number)
        .filter((w) => w > 0),
    };
  };

  /**
   * The layer of a slide, made on the first stroke.
   *
   * `clientWidth` and `clientHeight` are the box's own size before the deck
   * scales it -- a transform does not change layout -- so they are the nominal
   * size this slide was composed at, padding included and border excluded,
   * which is exactly the area an absolutely positioned child covers.
   */
  const layerFor = (chunk) => {
    let layer = chunk.querySelector(":scope > svg.slide-ink");
    if (!layer) {
      layer = document.createElementNS(SVG_NS, "svg");
      layer.setAttribute("class", "slide-ink");
      layer.setAttribute("preserveAspectRatio", "none");
      layer.style.cssText = "position:absolute;left:0;top:0;width:100%;height:100%;pointer-events:none;z-index:3;overflow:visible";
      chunk.appendChild(layer);
    }
    const w = chunk.clientWidth || 1280;
    const h = chunk.clientHeight || 720;
    layer.setAttribute("viewBox", `0 0 ${w} ${h}`);
    return layer;
  };

  /**
   * Where the layer is on screen, and how its box maps to the slide.
   *
   * Read once, when the stroke begins, and not at every sample. Asking an
   * element for its rectangle forces the browser to settle the layout of the
   * page first, and in the editor that page holds the whole deck and its
   * cells -- while a pen reports its position in coalesced batches, a dozen
   * samples to the move, each of which was buying a full layout. A thousand
   * forced layouts a second is not something a tablet forgives, and it is
   * invisible in a test page with nothing in it, which is why a probe written
   * on the device found the drawing itself blameless.
   *
   * Nothing moves under a hand that is writing, so one reading holds for the
   * stroke. A window resized mid-stroke would place the rest of that one line
   * by the old reading, and the next stroke is right again.
   */
  const frameOf = (layer) => {
    const rect = layer.getBoundingClientRect();
    if (!(rect.width > 0) || !(rect.height > 0)) return null;
    const box = layer.viewBox.baseVal;
    return { left: rect.left, top: rect.top, sx: box.width / rect.width, sy: box.height / rect.height };
  };

  /** Where a pointer is on the nominal slide, through that one reading. */
  const rawPointIn = (frame, ev) => ({
    // As the pen reported it, in coordinates of the nominal slide. This is
    // the filter's input and nothing is written from it directly, so rounding
    // here only threw away the detail the filter exists to work on -- it made
    // the tremor jump in half-pixel steps before the filter ever saw it.
    x: (ev.clientX - frame.left) * frame.sx,
    y: (ev.clientY - frame.top) * frame.sy,
  });

  /**
   * The sample, heard rather than obeyed.
   *
   * One pole, no history to keep: the drawn point moves a fraction of the way
   * towards each sample, so the tremor between two of them cancels instead of
   * being written down. Rounded afterwards, since whole pixels of the nominal
   * slide are what ends up in the file.
   */
  const smoothed = (stroke, raw) => {
    const a = settings().smooth;
    if (a >= 1 || !stroke.smooth) {
      stroke.smooth = { x: raw.x, y: raw.y };
      return { x: fine(raw.x), y: fine(raw.y) };
    }
    stroke.smooth = { x: stroke.smooth.x + a * (raw.x - stroke.smooth.x), y: stroke.smooth.y + a * (raw.y - stroke.smooth.y) };
    return { x: fine(stroke.smooth.x), y: fine(stroke.smooth.y) };
  };

  /** Whether this pointer is a drawing one, before anything else reads it. */
  const willDraw = (ev) => {
    // The laser owns the pointer while it is on: two trails from one hand
    // would be nobody's intent, and `l` turns it off on the way here.
    if (blocked(ev)) return false;
    // Ink belongs to the projection. In the ordinary slide view a pen is a
    // pointer like any other: it scrolls the pane and selects the text, which
    // is what one expects of it while writing the document rather than
    // showing it. That is also what makes it safe for this module never to
    // cancel an event -- the stylesheet already forbids scrolling, zooming
    // and selecting on a projected slide, and nowhere else.
    if (!preview.classList.contains("presenting")) return false;
    // A hand, not a hand's intention. Read before the mode is consulted,
    // since the annotation mode is exactly where this used to be missed.
    if (ev.pointerType === "touch" && Math.max(ev.width || 0, ev.height || 0) >= settings().palmSize) return false;
    // The annotation mode first, and for every kind of pointer. It is the
    // switch the button throws, and it means "I am writing with what I am
    // holding" -- asking it afterwards left the pen out, since the pen was
    // answered by its own setting and never reached this line.
    // The other end of an Apple Pencil, which WebKit announces as its own
    // kind of pointer. Nothing to configure and nothing to turn on: a tool
    // held upside down says what it is for.
    if (ev.pointerType === "eraser") return true;
    // Nothing in hand: every contact belongs to the deck, which is what makes
    // a projection navigable with the pen one happens to be holding.
    if (tool === "none") return false;
    // A finger navigates even with a tool in hand -- unless the deck says its
    // audience has no pen to hold.
    if (ev.pointerType === "touch") return settings().touch === true;
    return true;
  };

  /**
   * Open a stroke at this event, or say why not.
   *
   * Called by the pointer coming down, and -- when that never arrived -- by
   * the first movement made in contact. An iPad showed twenty-four movements
   * of a pen with no stroke under any of them, the hand having landed three
   * fingers at once a moment earlier: whatever ate that pointerdown, the pen
   * was plainly writing, and the line it was drawing is recoverable.
   */
  const beginStroke = (ev, { overControl = false } = {}) => {
    if (!willDraw(ev)) {
      stats.refused += 1;
      const big = Math.max(ev.width || 0, ev.height || 0) >= settings().palmSize;
      if (ev.pointerType === "touch" && (big || drawing || Date.now() - lastPenAt < PALM_WINDOW_MS)) {
        stats.palms += 1;
        lastRefusal = "palm";
        trace("palm", ev);
        // Refused, and nothing more. Cancelling a palm's events was meant to
        // keep the browser from making a gesture of it, and it is the worst
        // moment to ask the gesture manager anything: the hand lands a
        // millisecond before the pen, and the pen's next contact was the one
        // that went missing. touch-action: none already says, declaratively,
        // that there is nothing here to pan or pinch.
        ev.stopPropagation();
        return false;
      }
      lastRefusal = "refused";
      trace("no", ev);
      return false;
    }
    if (ev.pointerType === "pen") {
      lastPenAt = Date.now();
      if (ev.pressure > 0) sawPenPressure = true;
    }
    // A pointer coming down is a new stroke, whatever this module believed it
    // was doing. There is one pointerdown per contact, so a stroke still open
    // here is one whose end was lost -- iOS takes a gesture back now and then
    // and does not always say so -- and the pen reuses the same identifier
    // for the next contact. Guarding on that identifier is what dropped the
    // bar of a handwritten A: the two diagonals drew, the lift went unheard,
    // and the bar was refused for being the same pointer as the stroke the
    // module still thought was running. The orphan is simply abandoned where
    // it was last seen.
    if (drawing) {
      drawing = null;
      stats.orphans += 1;
    }
    const chunk = chunkAt(preview, ev);
    if (!chunk) {
      stats.noSlide += 1;
      lastRefusal = "off-slide";
      trace("off", ev);
      return false;
    }
    // A link, a cell's editor or a button is still itself: one may want to
    // follow a link with the pen rather than write over it.
    // A control is a control for a contact that stays put -- one may want to
    // follow a link or press a button with the pen. A pointer that is moving
    // while in contact is writing, whatever it happens to be over, which is
    // why the rescue below sets `overControl`. The bar of a letter is not
    // owed to whichever button the projection happens to have put there.
    const own = ev.target.closest?.(OWN_UI);
    const widget = own || (overControl ? null : ev.target.closest?.("a, button, summary, input, textarea, .cm-editor"));
    if (widget) {
      stats.onWidget += 1;
      // Named, because this refusal turned out to be the whole bug and I had
      // taken it for impossible: the bar of a letter landed on something the
      // module had decided was aimed at rather than written over.
      lastRefusal = `widget<${widget.tagName.toLowerCase()}${widget.className ? "." + String(widget.className).trim().split(/\s+/).join(".") : ""}>`;
      trace("widget", ev);
      return false;
    }
    const layer = layerFor(chunk);
    const frame = frameOf(layer);
    if ((ev.pointerType === "eraser" || tool === "erase") && frame) {
      // No stroke, no colour, no undo stack: an eraser leaves nothing behind.
      erasing = { pointerId: ev.pointerId, chunk, frame };
      rubOut(chunk, rawPointIn(frame, ev));
      trace("erase", ev);
      ev.stopPropagation();
      return true;
    }
    if (tool === "select" && frame) {
      const at = rawPointIn(frame, ev);
      if (picked && picked.chunk === chunk && within(at, picked.rect)) {
        // Inside the rectangle the hand is carrying, not drawing. A menu
        // would be in the way of the very gesture it sits on.
        dragging = { kind: "move", pointerId: ev.pointerId, from: at, dx: 0, dy: 0 };
        onPicked?.(null);
      } else {
        clearSelection();
        // Said even when there was nothing chosen: an offer to paste may be
        // standing with no selection behind it, and a fresh press anywhere
        // is the plainest way of declining it.
        onPicked?.(null);
        dragging = { kind: "rect", pointerId: ev.pointerId, from: at, chunk, layer, frame };
        showRect(layer, tidy(at, at));
        // Held still somewhere empty, with something taken: the offer to put
        // it down there. A press that travels is a rectangle being drawn and
        // takes the offer back; this is why it is timed from here rather
        // than from the lift.
        offered = null;
        if (clipboard) {
          clearTimeout(offerTimer);
          const pointerId = ev.pointerId;
          const x = ev.clientX;
          const y = ev.clientY;
          offerTimer = setTimeout(() => {
            offerTimer = 0;
            if (!dragging || dragging.kind !== "rect") return;
            layer.querySelector(":scope > rect.slide-select")?.remove();
            dragging = null;
            // Remembered rather than timed. Marking the moment the offer
            // appears is no use: the click that would turn the page is not
            // sent until the hand lets go, which is as long as the hand
            // likes -- and a press held one second past the offer turned the
            // page under the menu it had just put up.
            offered = pointerId;
            onOffer?.({ chunk, at, x, y });
          }, 450);
        }
      }
      trace(dragging.kind === "move" ? "carry" : "pick", ev);
      ev.stopPropagation();
      return true;
    }
    if (!frame) {
      stats.noSlide += 1;
      return false;
    }
    const start = rawPointIn(frame, ev);
    const { color, width } = settings();
    const group = document.createElementNS(SVG_NS, "g");
    group.setAttribute("class", "slide-stroke");
    group.setAttribute("fill", "none");
    group.setAttribute("stroke", color);
    group.setAttribute("stroke-width", String(width));
    group.setAttribute("stroke-linecap", "round");
    group.setAttribute("stroke-linejoin", "round");
    const path = document.createElementNS(SVG_NS, "path");
    // A dot to begin with: a zero-length line, which a round cap draws as a disc.
    const head = `M ${fine(start.x)} ${fine(start.y)}`;
    path.setAttribute("d", `${head} L ${fine(start.x)} ${fine(start.y)}`);
    group.appendChild(path);
    layer.appendChild(group);
    drawing = {
      layer,
      group,
      path,
      frame,
      committed: head,
      // Kept for the lift: the curve fitting needs the places the hand went
      // through, which the path data no longer says once it is written as
      // quadratics through midpoints.
      points: [[start.x, start.y]],
      previous: start,
      smooth: { x: start.x, y: start.y },
      segments: 0,
      pointerId: ev.pointerId,
      chunk,
    };
    stats.started += 1;
    trace("draw", ev);
    if (!strokes.has(chunk)) strokes.set(chunk, []);
    strokes.get(chunk).push(group);
    // No pointer capture, deliberately. It was never needed: these listeners
    // sit on the pane, which covers the whole screen while projecting, so a
    // stroke that wanders off the slide is heard all the same. And it is the
    // last mechanism in this module that could explain what an iPad's own log
    // shows -- every stroke that works is followed by its capture being
    // released, and the pen contact that should come next is not delivered at
    // all, neither accepted nor refused.
    // Not preventDefault. The slide already tells the browser what it may do
    // with a touch -- touch-action: none, user-select: none -- declaratively,
    // before any event is dispatched. Cancelling the events on top of that is
    // how one asks the gesture manager to arbitrate, and an iPad delivered
    // the first contact of a letter and then nothing: the second was neither
    // accepted nor refused, it never arrived. Everything this module needs is
    // had by listening.
    ev.stopPropagation();
    return true;
  };

  /** Which stroke, if any, the tip is on. */
  const strokeUnder = (chunk, point, radius) => {
    const layer = chunk.querySelector(":scope > svg.slide-ink");
    if (!layer || typeof SVGGeometryElement === "undefined") return null;
    // A ring of samples around the tip rather than the tip alone: the path
    // itself answers whether a point falls on its stroke, exactly, and a
    // single point would ask the hand for an accuracy it has not got.
    const around = [[0, 0]];
    for (let angle = 0; angle < 360; angle += 45) {
      around.push([radius * Math.cos((angle * Math.PI) / 180), radius * Math.sin((angle * Math.PI) / 180)]);
    }
    const groups = Array.prototype.slice.call(layer.querySelectorAll("g.slide-stroke")).reverse();
    for (const group of groups) {
      for (const path of group.querySelectorAll("path")) {
        if (typeof path.isPointInStroke !== "function") continue;
        for (const [dx, dy] of around) {
          try {
            if (path.isPointInStroke(new DOMPoint(point.x + dx, point.y + dy))) return group;
          } catch {
            /* a path with no geometry yet answers nothing */
          }
        }
      }
    }
    return null;
  };

  /** Where a stroke lies, in the coordinates it was drawn in. */
  const boxOf = (group) => {
    let box = null;
    for (const path of group.querySelectorAll("path")) {
      let b = null;
      try {
        b = path.getBBox();
      } catch {
        continue;
      }
      if (!b || (!b.width && !b.height)) continue;
      box = box
        ? {
            x0: Math.min(box.x0, b.x),
            y0: Math.min(box.y0, b.y),
            x1: Math.max(box.x1, b.x + b.width),
            y1: Math.max(box.y1, b.y + b.height),
          }
        : { x0: b.x, y0: b.y, x1: b.x + b.width, y1: b.y + b.height };
    }
    return box;
  };

  const inside = (box, rect) => box && box.x0 >= rect.x0 && box.x1 <= rect.x1 && box.y0 >= rect.y0 && box.y1 <= rect.y1;
  const within = (point, rect) => point.x >= rect.x0 && point.x <= rect.x1 && point.y >= rect.y0 && point.y <= rect.y1;
  const tidy = (a, b) => ({ x0: Math.min(a.x, b.x), y0: Math.min(a.y, b.y), x1: Math.max(a.x, b.x), y1: Math.max(a.y, b.y) });

  /** The dashed rectangle itself, which lives in the layer like the ink does. */
  const showRect = (layer, rect) => {
    let box = layer.querySelector(":scope > rect.slide-select");
    if (!box) {
      box = document.createElementNS(SVG_NS, "rect");
      box.setAttribute("class", "slide-select");
      box.setAttribute("fill", "rgba(25,113,208,0.08)");
      box.setAttribute("stroke", "#1971c2");
      box.setAttribute("stroke-width", "2");
      box.setAttribute("stroke-dasharray", "8 6");
      layer.appendChild(box);
    }
    box.setAttribute("x", String(rect.x0));
    box.setAttribute("y", String(rect.y0));
    box.setAttribute("width", String(Math.max(0, rect.x1 - rect.x0)));
    box.setAttribute("height", String(Math.max(0, rect.y1 - rect.y0)));
    return box;
  };

  /** Where a selection sits on the screen, for whoever puts furniture by it. */
  const screenRect = (frame, rect) => ({
    left: frame.left + rect.x0 / frame.sx,
    right: frame.left + rect.x1 / frame.sx,
    top: frame.top + rect.y0 / frame.sy,
    bottom: frame.top + rect.y1 / frame.sy,
  });

  /** Nothing chosen, nothing drawn to say so, and the view told. */
  const clearSelection = () => {
    if (!picked) return;
    picked.layer?.querySelector(":scope > rect.slide-select")?.remove();
    for (const group of picked.groups) group.removeAttribute("data-selected");
    picked = null;
    onPicked?.(null);
  };

  /** What the rectangle encloses, marked. */
  const chooseIn = (chunk, layer, frame, rect) => {
    const groups = Array.prototype.slice.call(layer.querySelectorAll("g.slide-stroke")).filter((group) => inside(boxOf(group), rect));
    for (const group of groups) group.setAttribute("data-selected", "1");
    picked = { chunk, layer, frame, rect, groups };
    showRect(layer, rect);
    if (groups.length) onPicked?.({ count: groups.length, ...screenRect(frame, rect) });
    return groups.length;
  };

  /** The move, written into the trajectories so that nothing else has to know. */
  const dropSelection = (dx, dy) => {
    if (!picked || (!dx && !dy)) return;
    for (const group of picked.groups) {
      group.removeAttribute("transform");
      for (const path of group.querySelectorAll("path")) path.setAttribute("d", shiftPath(path.getAttribute("d"), dx, dy));
    }
    picked.rect = { x0: picked.rect.x0 + dx, y0: picked.rect.y0 + dy, x1: picked.rect.x1 + dx, y1: picked.rect.y1 + dy };
    showRect(picked.layer, picked.rect);
    onChange?.();
  };

  /**
   * What was taken, until the editor closes.
   *
   * A selection copied or cut is kept as the data a stroke is made of --
   * colour, width, trajectories -- moved so that the group's own corner is
   * the origin, which is what lets it be put down anywhere, on any slide, at
   * any size of screen. Empty when the editor opens, and cutting fills it,
   * so a deletion can be put back by pasting it.
   */
  let clipboard = null;

  const takeSelection = ({ cut }) => {
    if (!picked || !picked.groups.length) return 0;
    const box = picked.rect;
    clipboard = {
      width: box.x1 - box.x0,
      height: box.y1 - box.y0,
      strokes: picked.groups.map((group) => ({
        color: group.getAttribute("stroke"),
        width: Number(group.getAttribute("stroke-width")) || DEFAULTS.width,
        pieces: Array.prototype.slice.call(group.querySelectorAll("path")).map((path) => shiftPath(path.getAttribute("d"), -box.x0, -box.y0)),
      })),
    };
    const taken = picked.groups.length;
    if (cut) {
      const stack = strokes.get(picked.chunk);
      for (const group of picked.groups) {
        group.remove();
        const at = stack ? stack.indexOf(group) : -1;
        if (at >= 0) stack.splice(at, 1);
      }
      clearSelection();
      onChange?.();
    }
    return taken;
  };

  /** The clipboard put down with its middle where the hand asked. */
  const pasteAt = (chunk, where) => {
    if (!clipboard || !chunk) return 0;
    const layer = layerFor(chunk);
    const frame = frameOf(layer);
    if (!frame) return 0;
    const dx = where.x - clipboard.width / 2;
    const dy = where.y - clipboard.height / 2;
    const laid = [];
    for (const stroke of clipboard.strokes) {
      const group = document.createElementNS(SVG_NS, "g");
      group.setAttribute("class", "slide-stroke");
      group.setAttribute("fill", "none");
      group.setAttribute("stroke", stroke.color);
      group.setAttribute("stroke-width", String(stroke.width));
      group.setAttribute("stroke-linecap", "round");
      group.setAttribute("stroke-linejoin", "round");
      for (const piece of stroke.pieces) {
        const path = document.createElementNS(SVG_NS, "path");
        path.setAttribute("d", shiftPath(piece, dx, dy));
        group.appendChild(path);
      }
      layer.appendChild(group);
      if (!strokes.has(chunk)) strokes.set(chunk, []);
      strokes.get(chunk).push(group);
      laid.push(group);
    }
    // Put down and still in hand: the copy is selected where it landed, so
    // it can be nudged into place straight away, and so that something
    // visibly happened.
    clearSelection();
    const rect = { x0: dx, y0: dy, x1: dx + clipboard.width, y1: dy + clipboard.height };
    for (const group of laid) group.setAttribute("data-selected", "1");
    picked = { chunk, layer, frame, rect, groups: laid };
    showRect(layer, rect);
    onPicked?.({ count: laid.length, ...screenRect(frame, rect) });
    onChange?.();
    return laid.length;
  };

  /** The eraser passing over: whatever it touches goes, whole strokes at a time. */
  const rubOut = (chunk, point) => {
    const group = strokeUnder(chunk, point, settings().eraser);
    if (!group) return false;
    group.remove();
    const stack = strokes.get(chunk);
    const at = stack ? stack.indexOf(group) : -1;
    if (at >= 0) stack.splice(at, 1);
    stats.erased += 1;
    onChange?.();
    return true;
  };

  const onPointerDown = (ev) => {
    stats.down += 1;
    stats.kinds.add(ev.pointerType || "?");
    const started = beginStroke(ev);
    record("d", ev, started ? (ev.pointerType === "eraser" ? " erase" : " draw") : ` ${lastRefusal}`);
  };

  const onPointerMove = (ev) => {
    if (erasing && ev.pointerId === erasing.pointerId) {
      const samples = typeof ev.getCoalescedEvents === "function" ? ev.getCoalescedEvents() : [ev];
      for (const sample of samples.length ? samples : [ev]) rubOut(erasing.chunk, rawPointIn(erasing.frame, sample));
      return;
    }
    if (dragging && ev.pointerId === dragging.pointerId) {
      if (dragging.kind === "rect") {
        const at = rawPointIn(dragging.frame, ev);
        if (offerTimer && (Math.abs(at.x - dragging.from.x) > 6 || Math.abs(at.y - dragging.from.y) > 6)) {
          clearTimeout(offerTimer);
          offerTimer = 0;
        }
        showRect(dragging.layer, tidy(dragging.from, at));
      } else if (picked) {
        // Shown with a transform while the hand holds it, written into the
        // trajectories when it lets go: moving is cheap to watch and exact
        // to keep.
        const at = rawPointIn(picked.frame, ev);
        dragging.dx = at.x - dragging.from.x;
        dragging.dy = at.y - dragging.from.y;
        const move = `translate(${dragging.dx} ${dragging.dy})`;
        for (const group of picked.groups) group.setAttribute("transform", move);
        picked.layer.querySelector(":scope > rect.slide-select")?.setAttribute("transform", move);
      }
      ev.stopPropagation();
      return;
    }
    if (ev.pointerType === "pen") {
      lastPenAt = Date.now();
      if (ev.pressure > 0) sawPenPressure = true;
    }
    // The palm again, dragging across the glass beside the pen.
    if (ev.pointerType === "touch" && settings().touch !== true && (drawing || Date.now() - lastPenAt < PALM_WINDOW_MS)) {
      ev.stopPropagation();
      return;
    }
    if (!drawing || ev.pointerId !== drawing.pointerId) {
      // A pen moving with no stroke under it: the contact was refused, or its
      // start never reached us. Counted either way, since it is the one fact
      // that separates "the browser kept the movements" from "we dropped
      // them" -- and then rescued, if the pen is really in contact. Pressure
      // or a pressed button is what tells writing from hovering; a pen held
      // above the glass reports neither.
      if (ev.pointerType !== "pen") return;
      // A pen reports its movements while it hovers, and iPadOS gives the
      // hovering pen one identifier and every contact a fresh one -- 58 hover
      // moves between two letters, measured. Those are not strays, they are a
      // pen on its way somewhere, and counting them as anomalies sent this
      // investigation down a false trail for a day.
      const touching = ev.pressure > 0 || (ev.buttons & 1) === 1;
      if (!touching && !(settings().touch === true && !sawPenPressure)) return;
      // Only writing is rescued. A pen reports movement while it is held
      // still -- there is always a tremor -- and with the rectangle in hand
      // that woke a fresh selection under a press that was busy offering to
      // paste: the menu appeared and vanished in the same breath, on a
      // tablet and never with a mouse, which does not move when nobody
      // moves it. The eraser and the rectangle lose nothing by this: their
      // contact is answered at the press and has no stroke to lose.
      if (tool !== "write") return;
      stats.strayMoves += 1;
      record("m", ev, " stray");
      trace("rescue", ev);
      if (!beginStroke(ev, { overControl: true })) return;
      stats.rescued += 1;
      // Accepted is not the same as writing. The eraser and the rectangle
      // both answer yes to a contact and open no stroke, so the rescue has
      // to ask what it actually got before carrying on as if it had a line
      // under the pen.
      if (!drawing) return;
    }
    // Every sample the browser held back, or the event itself where that is
    // not offered: a fast stroke is reported once a frame, and a line drawn
    // through one point a frame is a polygon.
    const samples = typeof ev.getCoalescedEvents === "function" ? ev.getCoalescedEvents() : [ev];
    for (const sample of samples.length ? samples : [ev]) {
      const point = smoothed(drawing, rawPointIn(drawing.frame, sample));
      // A sample the hand did not really move to is a sample that costs a
      // segment and shows as a thicker spot where the pen hesitated. The step
      // is a hand's rather than a sensor's: a pen reports its position more
      // often than a hand changes it, and every extra sample is a curve in
      // the file for a movement nobody made.
      if (Math.abs(point.x - drawing.previous.x) < STEP && Math.abs(point.y - drawing.previous.y) < STEP) continue;
      drawing.committed += segmentTo(drawing.previous, point);
      drawing.points.push([point.x, point.y]);
      drawing.previous = point;
      drawing.segments += 1;
      drawing.samples = (drawing.samples || 0) + 1;
      if (drawing.segments >= SEGMENT_CAP) {
        // This piece ends exactly where the next one begins. Closing it at the
        // last midpoint instead left a gap the width of half a sample between
        // every pair of pieces -- invisible under a mouse, which samples
        // sparsely, and a row of little white notches under a pen at 120Hz.
        drawing.path.setAttribute("d", `${drawing.committed} L ${fine(point.x)} ${fine(point.y)}`);
        const next = document.createElementNS(SVG_NS, "path");
        drawing.group.appendChild(next);
        drawing.path = next;
        drawing.committed = `M ${point.x} ${point.y}`;
        drawing.segments = 0;
      }
    }
    drawing.path.setAttribute("d", `${drawing.committed} L ${fine(drawing.previous.x)} ${fine(drawing.previous.y)}`);
    record("m", ev);
  };

  /**
   * The stroke, rewritten as the few curves it deserves, once the pen lifts.
   *
   * While the hand is moving, a stroke is one quadratic per sample, because
   * the ink has to appear under the tip and not after it. That shape has done
   * its work by the time the pen comes up: the same line fits in a handful of
   * cubics, which is four to five times less file for a line that moves by
   * less than a quarter of its own width.
   *
   * Refused rather than forced in three cases: a deck that asks for no
   * fitting, a stroke too short to have a shape, and -- measured and not
   * assumed -- a fit that comes out no smaller than what it would replace,
   * which happens on a spike or a stroke folded back on itself.
   */
  const settle = (stroke) => {
    const tolerance = settings().fit;
    if (!stroke || !(tolerance > 0) || !stroke.points || stroke.points.length < 4) return;
    let curves = [];
    try {
      curves = fitStroke(stroke.points, tolerance);
    } catch {
      return;
    }
    if (!curves.length || curves.length >= stroke.points.length - 1) return;
    const d = curvesToPath(curves, fine);
    if (!d) return;
    const settled = document.createElementNS(SVG_NS, "path");
    settled.setAttribute("d", d);
    for (const piece of Array.prototype.slice.call(stroke.group.querySelectorAll("path"))) piece.remove();
    stroke.group.appendChild(settled);
  };

  const onPointerUp = (ev) => {
    // The hand letting go of a press that made an offer. It asked for the
    // menu, not for the next slide.
    if (offered !== null && ev.pointerId === offered) {
      offered = null;
      lastDrawEnd = Date.now();
      return;
    }
    if (erasing && ev.pointerId === erasing.pointerId) {
      erasing = null;
      // An erasing contact ends like a stroke, as far as the deck is
      // concerned: it was work on the slide, not a tap asking for the next
      // one. Without this, a rub short enough for iOS to call it a tap turned
      // the page -- which is why it happened sometimes and not always.
      lastDrawEnd = Date.now();
    }
    if (dragging && ev.pointerId === dragging.pointerId) {
      const held = dragging;
      dragging = null;
      clearTimeout(offerTimer);
      offerTimer = 0;
      if (held.kind === "rect") {
        const rect = tidy(held.from, rawPointIn(held.frame, ev));
        const thin = rect.x1 - rect.x0 < 6 && rect.y1 - rect.y0 < 6;
        // A tap rather than a rectangle: it chooses nothing, and says so by
        // leaving nothing on the slide.
        if (thin || !chooseIn(held.chunk, held.layer, held.frame, rect)) {
          held.layer.querySelector(":scope > rect.slide-select")?.remove();
          picked = null;
        }
      } else if (picked) {
        picked.layer.querySelector(":scope > rect.slide-select")?.removeAttribute("transform");
        dropSelection(held.dx, held.dy);
      }
      // Choosing and carrying are work on the slide, like erasing: the tap
      // that ends them must not also turn the page.
      lastDrawEnd = Date.now();
      return;
    }
    if (ev.type === "pointercancel") stats.cancel += 1;
    else stats.up += 1;
    const mine = drawing && ev.pointerId === drawing.pointerId;
    record(ev.type === "pointercancel" ? "X" : "u", ev, mine ? ` ${drawing.samples || 0}pts` : " stray");
    trace(`${ev.type === "pointercancel" ? "cancel" : "up"}${mine ? `(${drawing.samples || 0})` : ""}`, ev);
    if (!mine) return;
    settle(drawing);
    drawing = null;
    lastDrawEnd = Date.now();
    onChange?.();
  };

  /**
   * The capture changing hands. Counted, and nothing more.
   *
   * It used to end the stroke in progress, which was wrong twice over. The
   * event is delivered asynchronously, so the release that follows a stroke's
   * own pointerup can arrive *after* the next stroke has begun -- and a pen
   * reuses one identifier for every contact, so the echo of the finished
   * stroke killed the fresh one. That is the bar of a handwritten A, drawn
   * straight after the two diagonals and lost every time, while the same bar
   * drawn a moment later was fine.
   *
   * And losing a capture does not end anything by itself: the events keep
   * coming, to the element under the pen rather than the one that captured
   * it, and this module listens on the pane above both. A stroke that really
   * is over ends on its pointerup, its pointercancel, or -- if neither ever
   * comes -- on the next pointer coming down, which abandons it.
   */
  const onLostCapture = (ev) => {
    stats.lost += 1;
    record("L", ev);
  };

  /**
   * The Scribble guard.
   *
   * iPadOS watches every Pencil stroke to decide whether it is handwriting to
   * be turned into text, and while it deliberates it withholds the pen's
   * pointer events -- the first stroke of a letter arrives, the next one does
   * not arrive at all, and a moment later writing works again. A finger meets
   * none of that machinery, which is why a finger always worked here and a
   * pen did not. Turning Scribble off in the tablet's settings cures it
   * entirely; this is what spares one from having to.
   *
   * A non-passive `touchmove` whose default is cancelled stops the events
   * being swallowed -- the workaround accepted on Apple's own forum, against
   * a WebKit bug of the same era. Only for stylus touches: a finger must keep
   * its gestures, and the panorama is left alone altogether since a touch
   * there scrolls a deck rather than writing on it.
   */
  const onTouchMove = (ev) => {
    if (preview.classList.contains("panorama")) return;
    const touches = ev.changedTouches ? Array.prototype.slice.call(ev.changedTouches) : [];
    // `touchType` is WebKit's own, and the only place a touch says it came
    // from a pencil. Elsewhere it is undefined and nothing is cancelled.
    if (!touches.some((touch) => touch.touchType === "stylus")) return;
    // Not over our own furniture. Cancelling a touchmove is what keeps the
    // pen's events from being swallowed on a slide -- and it also suppresses
    // the click iOS would synthesize, so over the palette the cure took the
    // buttons with it: colours and modes could be tapped with a finger and
    // not with the pen one is holding. A tap on a control has nothing to
    // fear from Scribble anyway, there being no stroke for it to read.
    if (touches.some((touch) => touch.target?.closest?.(OWN_UI))) return;
    // And only where a stroke would actually be written. The cure costs the
    // synthesized click, and it was being paid everywhere: with nothing in
    // hand, or in the black band around a projected slide, the pen's tap was
    // swallowed and the margin stopped turning the page -- on an iPad alone,
    // since this is WebKit's own mechanism, and in writing and laser modes
    // alike, since this guard never asked which tool was in hand. Scribble
    // has nothing to steal where nothing is being written.
    // And only while a stroke is actually open.
    //
    // Cancelling a touchmove costs the click iOS would synthesize, and this
    // guard was paying that price for every contact the pen made -- so a tap
    // meant to turn the page, or the double tap in the corner that leaves
    // the projection, was answered by nothing at all. Narrowing it by place
    // was not enough, because the places where a tap must keep its click are
    // not the places where ink is refused.
    //
    // A stroke being open is the honest condition, and it is sufficient for
    // what the guard exists to do: iPadOS withholds the contact that follows
    // a stroke it is still reading, so cancelling during the stroke in hand
    // is what lets the next one through -- the bar of a handwritten A, drawn
    // straight after the two diagonals. A contact that writes nothing has no
    // next contact to protect.
    if (!drawing) return;
    if (ev.cancelable) ev.preventDefault();
  };
  /**
   * A stroke that wanders off the pane is still a stroke.
   *
   * This is what pointer capture used to buy, and it is bought here instead
   * by listening wider while a stroke is open: the window hears what the pane
   * no longer does, and nothing is asked of the system. The guard is the
   * stroke itself -- with none open, these listeners do nothing at all.
   */
  const onWindowMove = (ev) => {
    if (drawing && ev.pointerId === drawing.pointerId && ev.target !== preview && !preview.contains(ev.target)) onPointerMove(ev);
  };
  const onWindowUp = (ev) => {
    if (drawing && ev.pointerId === drawing.pointerId && ev.target !== preview && !preview.contains(ev.target)) onPointerUp(ev);
  };
  window.addEventListener("pointermove", onWindowMove, true);
  window.addEventListener("pointerup", onWindowUp, true);
  window.addEventListener("pointercancel", onWindowUp, true);

  preview.addEventListener("touchmove", onTouchMove, { passive: false, capture: true });

  preview.addEventListener("pointerdown", onPointerDown, true);
  preview.addEventListener("lostpointercapture", onLostCapture, true);
  preview.addEventListener("pointermove", onPointerMove, true);
  preview.addEventListener("pointerup", onPointerUp, true);
  preview.addEventListener("pointercancel", onPointerUp, true);

  return {
    /** For the pane's own handlers: this pointer is writing, not navigating. */
    willDraw,
    /**
     * Whether the click now arriving is the end of a stroke.
     *
     * A pen that draws also produces a click, and that click would turn the
     * page under the line just written. There is no pointer type on a click
     * event, so it is read from the stroke that just ended.
     */
    justDrew: () => Date.now() - lastDrawEnd < 400,
    /** Which one is in hand, and the only way to change it. */
    tool: () => tool,
    setTool: (wanted) => {
      tool = ["write", "erase", "select"].includes(wanted) ? wanted : "none";
      if (tool !== "select") clearSelection();
      return tool;
    },
    isOn: () => tool === "write",
    isErasing: () => tool === "erase",
    isSelecting: () => tool === "select",
    /** How many strokes the rectangle holds, for whoever wants to say so. */
    pickedCount: () => (picked ? picked.groups.length : 0),
    dropSelection: clearSelection,
    /**
     * The palette turned on what is already there.
     *
     * With something caught under the rectangle, a colour or a weight picked
     * in the palette is plainly meant for it rather than for the next line:
     * the hand is looking at what it chose. The selection survives, so one
     * can try a colour, then a weight, then move the lot.
     */
    restyleSelection: ({ color, width } = {}) => {
      if (!picked || !picked.groups.length) return 0;
      for (const group of picked.groups) {
        if (color) group.setAttribute("stroke", color);
        if (Number(width) > 0) group.setAttribute("stroke-width", String(Number(width)));
      }
      onChange?.();
      return picked.groups.length;
    },
    /** Taken, with or without leaving the original behind. */
    copySelection: () => takeSelection({ cut: false }),
    cutSelection: () => takeSelection({ cut: true }),
    hasClipboard: () => Boolean(clipboard && clipboard.strokes.length),
    pasteAt,
    /** What the palette offers, and what is in force. */
    style: () => settings(),
    /** The colour picked by hand, if one was: the deck's own is not it. */
    chosenColor: () => chosen.color,
    /** Likewise the weight, which the laser borrows when it is pointing. */
    chosenWidth: () => chosen.width,
    /** What the palette chose. A null gives the deck its say back. */
    setStyle: ({ color, width } = {}) => {
      if (color !== undefined) chosen.color = color;
      if (width !== undefined) chosen.width = Number(width) > 0 ? Number(width) : null;
    },
    /** A stroke is being written -- or rubbed out -- right now. */
    isDrawing: () => Boolean(drawing || erasing || dragging),
    /**
     * The ink of every slide, as something that can be written down.
     *
     * A stroke is already its own storage -- the path data is what was drawn,
     * in coordinates of the nominal slide -- so a snapshot is a reading, not
     * a conversion. Keyed by the slide's own identifier where it has one, and
     * by its rank otherwise, which is what lets ink be lifted off slides that
     * are about to be rewritten and put back on the same ones afterwards.
     */
    snapshot: (by = "id") => {
      const out = {};
      const chunks = Array.prototype.slice.call(preview.querySelectorAll(":scope > html-chunk"));
      chunks.forEach((chunk, index) => {
        const layer = chunk.querySelector(":scope > svg.slide-ink");
        if (!layer) return;
        const drawn = Array.prototype.slice.call(layer.querySelectorAll("g.slide-stroke")).map((group) => ({
          color: group.getAttribute("stroke"),
          width: Number(group.getAttribute("stroke-width")) || DEFAULTS.width,
          pieces: Array.prototype.slice.call(group.querySelectorAll("path")).map((path) => path.getAttribute("d")),
        }));
        if (!drawn.length) return;
        const key = by === "index" ? String(index) : chunk.dataset.slideId;
        if (key) out[key] = drawn;
      });
      return out;
    },

    /** The same, put back. What a slide already carries is replaced. */
    restore: (data, by = "id") => {
      if (!data || typeof data !== "object") return 0;
      // Whatever was picked out was picked out of strokes that are about to
      // be replaced: the rectangle would be pointing at nothing.
      clearSelection();
      const chunks = Array.prototype.slice.call(preview.querySelectorAll(":scope > html-chunk"));
      let laid = 0;
      chunks.forEach((chunk, index) => {
        const key = by === "index" ? String(index) : chunk.dataset.slideId;
        const drawn = key ? data[key] : null;
        chunk.querySelector(":scope > svg.slide-ink")?.remove();
        strokes.delete(chunk);
        if (!Array.isArray(drawn) || !drawn.length) return;
        const layer = layerFor(chunk);
        const stack = [];
        for (const stroke of drawn) {
          const group = document.createElementNS(SVG_NS, "g");
          group.setAttribute("class", "slide-stroke");
          group.setAttribute("fill", "none");
          group.setAttribute("stroke", stroke.color || DEFAULTS.color);
          group.setAttribute("stroke-width", String(Number(stroke.width) > 0 ? stroke.width : DEFAULTS.width));
          group.setAttribute("stroke-linecap", "round");
          group.setAttribute("stroke-linejoin", "round");
          for (const d of Array.isArray(stroke.pieces) ? stroke.pieces : []) {
            if (typeof d !== "string" || !/^[\sMLQCAZmlqcaz0-9.,-]+$/.test(d)) continue;
            const path = document.createElementNS(SVG_NS, "path");
            path.setAttribute("d", d);
            group.appendChild(path);
          }
          if (!group.firstChild) continue;
          layer.appendChild(group);
          stack.push(group);
          laid += 1;
        }
        strokes.set(chunk, stack);
      });
      return laid;
    },

    /** A reading of what the pen did, for slides.inkDebug. */
    stats: () => ({ ...stats, kinds: [...stats.kinds].join("/"), events: stats.events.join(" "), log: stats.log.join("\n") }),
    /** The stream, cleared, so one letter can be read on its own. */
    clearLog: () => {
      stats.log.length = 0;
      stats.events.length = 0;
      logStart = 0;
      // The counters too: a line that counts a whole session beside a log
      // that starts here is two different stories told as one.
      for (const key of ["down", "started", "orphans", "up", "cancel", "lost", "noSlide", "onWidget", "refused", "palms", "strayMoves", "rescued"])
        stats[key] = 0;
    },
    toggle: () => {
      tool = tool === "write" ? "none" : "write";
      clearSelection();
      return tool === "write";
    },
    off: () => {
      tool = "none";
      clearSelection();
    },
    /** The last stroke of this slide, taken back. */
    undo: (chunk) => {
      const stack = chunk && strokes.get(chunk);
      const stroke = stack?.pop();
      // The whole stroke, however many pieces it was written in.
      if (stroke) stroke.remove();
      if (stroke) onChange?.();
      return Boolean(stroke);
    },
    /** This slide, wiped. */
    clearSlide: (chunk) => {
      const layer = chunk?.querySelector?.(":scope > svg.slide-ink");
      if (!layer) return false;
      layer.remove();
      strokes.delete(chunk);
      onChange?.();
      return true;
    },
    hasInk: (chunk) => Boolean(chunk?.querySelector?.(":scope > svg.slide-ink")?.firstChild),
    /** How many strokes are on the slides right now: a render that took them away is seen here. */
    count: () => preview.querySelectorAll("svg.slide-ink g.slide-stroke").length,
    destroy: () => {
      window.removeEventListener("pointermove", onWindowMove, true);
      window.removeEventListener("pointerup", onWindowUp, true);
      window.removeEventListener("pointercancel", onWindowUp, true);
      preview.removeEventListener("touchmove", onTouchMove, { capture: true });
      preview.removeEventListener("pointerdown", onPointerDown, true);
      preview.removeEventListener("lostpointercapture", onLostCapture, true);
      preview.removeEventListener("pointermove", onPointerMove, true);
      preview.removeEventListener("pointerup", onPointerUp, true);
      preview.removeEventListener("pointercancel", onPointerUp, true);
      drawing = null;
      erasing = null;
      dragging = null;
      tool = "none";
    },
  };
}
