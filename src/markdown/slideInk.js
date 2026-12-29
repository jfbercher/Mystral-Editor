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

/** Red, and a line a little thicker than the prose, unless the deck says otherwise. */
const DEFAULTS = { color: "#e03131", width: 4, pen: true };

const SVG_NS = "http://www.w3.org/2000/svg";

/** The slide an event happened on, or null when it happened beside one. */
function chunkOf(target) {
  return target?.closest?.("html-chunk") ?? null;
}

/**
 * A stroke as a path, smoothed through the midpoints of the samples.
 *
 * Joining the samples with straight lines shows every one of them as a corner
 * on a slow stroke, and a pen reports a lot of samples. Each segment is drawn
 * as a quadratic whose control point is the sample itself and whose end is the
 * midpoint of the next one, which rounds the corners without inventing any
 * curve the hand did not make.
 */
function pathOf(points) {
  if (points.length === 0) return "";
  if (points.length === 1) {
    const [p] = points;
    // A dot: a zero-length line, which a round cap renders as a disc.
    return `M ${p.x} ${p.y} L ${p.x} ${p.y}`;
  }
  let d = `M ${points[0].x} ${points[0].y}`;
  for (let i = 1; i < points.length - 1; i += 1) {
    const a = points[i];
    const b = points[i + 1];
    d += ` Q ${a.x} ${a.y} ${(a.x + b.x) / 2} ${(a.y + b.y) / 2}`;
  }
  const last = points[points.length - 1];
  d += ` L ${last.x} ${last.y}`;
  return d;
}

export function createSlideInk(preview, getSettings, { blocked = () => false } = {}) {
  /** Strokes drawn on each slide, newest last, so that undo has a stack. */
  const strokes = new WeakMap();
  let penMode = false; // the mouse and the finger draw too
  let drawing = null; // { layer, path, points, pointerId, chunk }
  let lastDrawEnd = 0;

  const settings = () => {
    const ink = getSettings()?.ink ?? {};
    return {
      color: ink.color || DEFAULTS.color,
      width: Number(ink.width) > 0 ? Number(ink.width) : DEFAULTS.width,
      pen: ink.pen !== false,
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

  /** Where a pointer is on the nominal slide, by proportion of the layer's box. */
  const pointIn = (layer, ev) => {
    const rect = layer.getBoundingClientRect();
    if (!(rect.width > 0) || !(rect.height > 0)) return null;
    const box = layer.viewBox.baseVal;
    return {
      x: Math.round((((ev.clientX - rect.left) / rect.width) * box.width + Number.EPSILON) * 10) / 10,
      y: Math.round((((ev.clientY - rect.top) / rect.height) * box.height + Number.EPSILON) * 10) / 10,
    };
  };

  /** Whether this pointer is a drawing one, before anything else reads it. */
  const willDraw = (ev) => {
    // The laser owns the pointer while it is on: two trails from one hand
    // would be nobody's intent, and `l` turns it off on the way here.
    if (blocked()) return false;
    if (ev.pointerType === "pen") return settings().pen;
    return penMode && (ev.pointerType === "mouse" || ev.pointerType === "touch");
  };

  const onPointerDown = (ev) => {
    if (!willDraw(ev) || drawing) return;
    const chunk = chunkOf(ev.target);
    if (!chunk) return;
    // A link, a cell's editor or a button is still itself: one may want to
    // follow a link with the pen rather than write over it.
    if (ev.target.closest?.("a, button, summary, input, textarea, .cm-editor")) return;
    const layer = layerFor(chunk);
    const start = pointIn(layer, ev);
    if (!start) return;
    const { color, width } = settings();
    const path = document.createElementNS(SVG_NS, "path");
    path.setAttribute("fill", "none");
    path.setAttribute("stroke", color);
    path.setAttribute("stroke-width", String(width));
    path.setAttribute("stroke-linecap", "round");
    path.setAttribute("stroke-linejoin", "round");
    path.setAttribute("d", pathOf([start]));
    layer.appendChild(path);
    drawing = { layer, path, points: [start], pointerId: ev.pointerId, chunk };
    if (!strokes.has(chunk)) strokes.set(chunk, []);
    strokes.get(chunk).push(path);
    // The pane captures, not the layer: the layer takes no pointer events, and
    // a stroke that leaves the slide must still end on this pointer.
    try {
      preview.setPointerCapture(ev.pointerId);
    } catch {
      /* a pointer that cannot be captured still draws, it just may be lost */
    }
    ev.preventDefault();
    ev.stopPropagation();
  };

  const onPointerMove = (ev) => {
    if (!drawing || ev.pointerId !== drawing.pointerId) return;
    // Every sample the browser held back, or the event itself where that is
    // not offered: a fast stroke is reported once a frame, and a line drawn
    // through one point a frame is a polygon.
    const samples = typeof ev.getCoalescedEvents === "function" ? ev.getCoalescedEvents() : [ev];
    for (const sample of samples.length ? samples : [ev]) {
      const point = pointIn(drawing.layer, sample);
      if (point) drawing.points.push(point);
    }
    drawing.path.setAttribute("d", pathOf(drawing.points));
    ev.preventDefault();
  };

  const onPointerUp = (ev) => {
    if (!drawing || ev.pointerId !== drawing.pointerId) return;
    try {
      preview.releasePointerCapture(ev.pointerId);
    } catch {
      /* already released with the pointer itself */
    }
    drawing = null;
    lastDrawEnd = Date.now();
  };

  preview.addEventListener("pointerdown", onPointerDown, true);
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
    isOn: () => penMode,
    toggle: () => {
      penMode = !penMode;
      return penMode;
    },
    off: () => {
      penMode = false;
    },
    /** The last stroke of this slide, taken back. */
    undo: (chunk) => {
      const stack = chunk && strokes.get(chunk);
      const path = stack?.pop();
      if (path) path.remove();
      return Boolean(path);
    },
    /** This slide, wiped. */
    clearSlide: (chunk) => {
      const layer = chunk?.querySelector?.(":scope > svg.slide-ink");
      if (!layer) return false;
      layer.remove();
      strokes.delete(chunk);
      return true;
    },
    hasInk: (chunk) => Boolean(chunk?.querySelector?.(":scope > svg.slide-ink")?.firstChild),
    destroy: () => {
      preview.removeEventListener("pointerdown", onPointerDown, true);
      preview.removeEventListener("pointermove", onPointerMove, true);
      preview.removeEventListener("pointerup", onPointerUp, true);
      preview.removeEventListener("pointercancel", onPointerUp, true);
      drawing = null;
      penMode = false;
    },
  };
}
