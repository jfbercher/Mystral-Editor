/**
 * A figure, full screen, while the deck is being presented.
 *
 * A projected figure is as small as the room is large, and the one moment it
 * matters is the moment somebody asks about it. A click puts it on the whole
 * screen, with its caption, and the next click puts it back.
 *
 * ── Why a clone ──────────────────────────────────────────────────────────
 *
 * The figure shown is a deep copy, and the original never moves. Taking the
 * node out of its slide would re-lay-out the chunk it belongs to -- which
 * holds live cells, their editors and their outputs -- for the duration of a
 * question. The copy costs a still picture where a cell's output would have
 * gone on updating, which is the right side of that trade in front of a room.
 *
 * ── Where the overlay is mounted ─────────────────────────────────────────
 *
 * Inside the pane, never in the document's body. A fullscreen element is
 * painted in the browser's top layer and everything outside it is not
 * rendered at all, whatever its `z-index` -- the lesson `previewPopup.js`
 * already paid for, and the one the cells' own figure viewer had not: it
 * mounts in the body, so during a projection it opened where nothing is
 * drawn. That one now takes a mount point and is given the pane while the
 * deck is up (`openFigureViewer`, pyodideRunner.js).
 *
 * The two stay distinct on purpose, each where it is useful. A cell's figure
 * is a plot one wants to go *into* -- wheel to zoom, drag to pan -- and has
 * no caption; a document's figure is already composed, carries its caption,
 * and wants to be seen whole. So this one fits to the screen and closes on
 * the next click, and a click on a cell's image falls through to the viewer
 * it already had.
 *
 * ── The animation ────────────────────────────────────────────────────────
 *
 * FLIP: the figure's rectangle is read first, the copy is laid out at its
 * final size, and the difference between the two is played as one transform.
 * The rectangle comes from `getBoundingClientRect`, which already accounts
 * for the scale the slide is drawn at -- but the copy is mounted outside the
 * scaled chunk, so it must be sized in screen pixels and never inherit that
 * scale a second time. A reader who has asked for less motion gets none.
 */

/** Just under the laser (2147483000), which must stay usable over a figure. */
const Z_INDEX = 2147482000;

const QUIET = () => typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;

/**
 * What a click opens: the whole figure when there is one, the image otherwise.
 *
 * The figure is looked for first and not in the same breath as the image:
 * `closest("figure, img")` answers with whichever is nearer, which is the
 * image itself whenever one clicks on it -- and the caption, the one thing
 * asked for here, is outside it.
 */
export function zoomableFrom(target) {
  if (!(target instanceof Element)) return null;
  // A link around an image is a link first: following it is what was asked.
  if (target.closest("a")) return null;
  return target.closest("figure") ?? target.closest("img");
}

/**
 * The picture, as large as the screen allows, the caption kept beside it.
 *
 * Written in pixels rather than left to `max-width` and `max-height`, which
 * cap a size without ever producing one: an image two hundred pixels wide on
 * a slide stays two hundred pixels wide under a cap of 92vw, and the figure
 * one asked to see larger is shown exactly as it was. So the room available
 * is measured, the caption's share of it is taken out, and the picture is
 * given the rest at its own proportions.
 *
 * The proportions come from `naturalWidth` when the browser has them and
 * from what the slide was already drawing otherwise -- an SVG without an
 * intrinsic size has none, and a figure drawn by a cell is often one.
 */
function fit(box, source) {
  const img = box.querySelector("img, svg");
  if (!img) return;
  const caption = box.querySelector("figcaption");
  const shown = source.querySelector?.("img, svg") ?? source;
  const rect = shown.getBoundingClientRect?.() ?? { width: 0, height: 0 };
  const nw = img.naturalWidth || rect.width || 1;
  const nh = img.naturalHeight || rect.height || 1;

  const availW = box.parentElement.clientWidth * 0.92;
  const availH = box.parentElement.clientHeight * 0.92 - (caption ? caption.getBoundingClientRect().height + 12 : 0);
  const k = Math.min(availW / nw, availH / nh);
  if (!Number.isFinite(k) || k <= 0) return;
  img.style.setProperty("width", `${Math.round(nw * k)}px`, "important");
  img.style.setProperty("height", `${Math.round(nh * k)}px`, "important");
}

export function createFigureZoom(preview) {
  let overlay = null;
  let closing = false;

  const strip = (node) => {
    // Ids are the document's, and a copy of one is a duplicate: references,
    // labels and anything looking a node up by id would find the wrong one.
    if (node.id) node.removeAttribute("id");
    node.querySelectorAll?.("[id]").forEach((child) => child.removeAttribute("id"));
    // A width written for the slide is a share of the slide; here it would be
    // a share of the screen, which is not the same thing and is never what is
    // wanted of a figure one has just asked to see larger. `!important`
    // because the copy is mounted inside the pane and the preview's own
    // stylesheet still reaches it -- a rule there sizes every figure, and an
    // inline property without it loses to the rule rather than to nothing.
    for (const el of [node, ...node.querySelectorAll("img, svg, figcaption")]) {
      el.style.setProperty("width", "auto", "important");
      el.style.setProperty("max-width", "none", "important");
      el.style.removeProperty("height");
      el.style.setProperty("margin", "0", "important");
      if (el.tagName === "IMG") el.draggable = false;
    }
    return node;
  };

  const close = () => {
    if (!overlay || closing) return;
    closing = true;
    const box = overlay.firstElementChild;
    const done = () => {
      document.removeEventListener("keydown", onKey, true);
      overlay?.remove();
      overlay = null;
      closing = false;
    };
    if (QUIET() || !box || !box.animate) return void done();
    const { dx, dy, scale } = box._from ?? { dx: 0, dy: 0, scale: 1 };
    box.animate([{ transform: "none" }, { transform: `translate(${dx}px, ${dy}px) scale(${scale})`, opacity: 0.4 }], {
      duration: 180,
      easing: "cubic-bezier(.4,0,.8,.4)",
    }).onfinish = done;
    overlay.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 180, easing: "linear", fill: "forwards" });
  };

  const open = (source) => {
    if (overlay) return close();
    const rect = source.getBoundingClientRect();
    if (!rect.width || !rect.height) return;

    overlay = document.createElement("div");
    overlay.className = "slide-figure-zoom";
    overlay.style.cssText = [
      "position:fixed",
      "inset:0",
      `z-index:${Z_INDEX}`,
      // The deck's own background, not a dark scrim. A figure enlarged is the
      // same figure: a line drawing with no background of its own, or a plot
      // whose axes are drawn in black, reads on the slide and disappears on
      // black. So the backdrop is what the slide is already painted with, and
      // the only thing that changes is the size.
      "background:var(--slide-bg, var(--panel-bg))",
      "display:flex",
      "align-items:center",
      "justify-content:center",
      "cursor:zoom-out",
      "touch-action:manipulation",
      "line-height:1.35",
    ].join(";");

    // The caption at the size it has in the deck, and not a size of its own.
    // The slide is laid out at its nominal width and drawn scaled, so what the
    // room sees is `--slide-font` multiplied by `--slide-scale`; the overlay is
    // not scaled, so that product is what it has to be told in pixels. Written
    // as the overlay's own size, which the copy then inherits exactly as a
    // caption inherits from its slide.
    const vars = getComputedStyle(preview);
    const deckFont = parseFloat(vars.getPropertyValue("--slide-font")) || 28;
    const deckScale = parseFloat(vars.getPropertyValue("--slide-scale")) || 1;
    overlay.style.fontSize = `${Math.max(10, Math.round(deckFont * deckScale))}px`;

    const box = document.createElement("div");
    box.style.cssText = [
      "max-width:92vw",
      "max-height:92vh",
      "display:flex",
      "flex-direction:column",
      "align-items:center",
      "gap:0.6em",
      "margin:0",
      "will-change:transform",
    ].join(";");
    box.appendChild(strip(source.cloneNode(true)));
    overlay.appendChild(box);
    // Anywhere, the figure included: the gesture that opened it closes it,
    // and a click meant for the overlay must not reach the deck underneath
    // and turn the page as well.
    overlay.addEventListener("click", (ev) => {
      ev.preventDefault();
      ev.stopPropagation();
      close();
    });
    document.addEventListener("keydown", onKey, true);
    preview.appendChild(overlay);

    fit(box, source);

    // Last, now that it is laid out, and then the difference between the two.
    const to = box.getBoundingClientRect();
    box._from = {
      dx: rect.left + rect.width / 2 - (to.left + to.width / 2),
      dy: rect.top + rect.height / 2 - (to.top + to.height / 2),
      scale: to.width ? Math.max(0.02, rect.width / to.width) : 1,
    };
    if (!QUIET() && box.animate) {
      const { dx, dy, scale } = box._from;
      box.animate(
        [
          { transform: `translate(${dx}px, ${dy}px) scale(${scale})`, opacity: 0.4 },
          { transform: "none", opacity: 1 },
        ],
        {
          duration: 220,
          easing: "cubic-bezier(.2,.7,.3,1)",
        },
      );
      overlay.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 160, easing: "linear" });
    }
  };

  /**
   * Every key closes the figure, and nothing else happens.
   *
   * One press to put the figure away, the next to move the deck on: a
   * lecturer who presses the right arrow while a figure fills the screen is
   * not asking for both at once. Taken in the capture phase and stopped
   * there, which is what makes topmost mean topmost -- the presentation
   * listens on `document` too, and it registered first, so on the way up its
   * Escape would already have ended the talk. The cells' figure viewer had
   * this fight before us and settled it the same way.
   */
  const onKey = (ev) => {
    if (!overlay || closing) return;
    if (["Shift", "Control", "Alt", "Meta", "CapsLock"].includes(ev.key)) return;
    ev.preventDefault();
    ev.stopImmediatePropagation();
    close();
  };

  return {
    isOpen: () => Boolean(overlay) && !closing,
    open,
    close,
    destroy: () => {
      document.removeEventListener("keydown", onKey, true);
      overlay?.remove();
      overlay = null;
      closing = false;
    },
  };
}
