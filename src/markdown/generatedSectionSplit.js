/**
 * Spreading a generated section over as many slides as it needs.
 *
 * The notes and the bibliography are collected after the last block of the
 * document, so in a deck they arrive as one slide and a deck of any size
 * overflows it. Nothing can be done about that in the source: there is no
 * heading to cut at, and no text to write a `+++` into -- the section does not
 * exist until it is rendered.
 *
 * It is cut here instead, and by measurement rather than by counting. Counting
 * would be the obvious thing and is the wrong one: measured on a default slide
 * (1280x720, 28px), the usable height is 622 pixels and the entries of a
 * bibliography ran from 36 to 182 -- one line to five. A fixed number of
 * entries per slide set for the short ones overflows on the long, and set for
 * the long ones leaves half a slide empty.
 *
 * So the section is laid out once, in a box that is a slide in every respect,
 * inside the preview's own root -- same stylesheet, same geometry, same font.
 * Each item is measured where it will actually be shown, and the items are
 * packed greedily into as many slides as that takes.
 *
 * The title and the rule that separates the section from the document go on
 * the first slide only. A continuation carries the list and nothing else: a
 * heading repeated on three slides reads as three sections.
 *
 * Heights are read with `offsetHeight`, not `getBoundingClientRect()`: a slide
 * carries `transform: scale()` to fit the pane, which scales what the
 * rectangle reports and leaves the layout untouched. The rectangle would
 * therefore measure the zoom.
 */

/** Height including the margins, which is what the next block has to clear. */
function outerHeight(el) {
  if (!el) return 0;
  const style = getComputedStyle(el);
  return el.offsetHeight + parseFloat(style.marginTop || 0) + parseFloat(style.marginBottom || 0);
}

/** The space a footer takes: its own box, never the auto margin above it. */
const footerBox = (el) => (el ? el.offsetHeight + parseFloat(getComputedStyle(el).marginBottom || 0) : 0);

/**
 * A header and a footer for the measuring box.
 *
 * Cloned from a slide that has them, which is exact -- a header holding a long
 * title wraps, and the clone wraps with it. On the first render in this mode
 * there is none yet: the slide view furnishes the slides after this runs. So
 * when the deck declares a header or a footer, a one-line stand-in is made
 * instead, which is the right height for all but a wrapping one, and the
 * geometry key brings the section back for a second measurement as soon as
 * the real ones exist.
 *
 * They are measured inside the box rather than on another slide, and that is
 * the point. A footer is pinned to the foot by `margin-top: auto`, and in a
 * flex column an auto margin absorbs every pixel of free space there is --
 * which is what pins it. `getComputedStyle` reports the *used* value, so read
 * from a half-empty slide that margin says hundreds of pixels: measured on a
 * nearly empty slide, 465 of them, making the furniture 535 pixels instead of
 * 70. Subtracted as a reservation, that is one slide's emptiness taken out of
 * another slide's budget, and the sections came out spread far too thin.
 */
function furnitureFor(preview, cls, expected) {
  const real = preview.querySelector(`:scope > html-chunk > .${cls}`);
  if (real) return real.cloneNode(true);
  if (!expected) return null;
  const el = document.createElement("div");
  el.className = cls;
  el.textContent = "\u00a0";
  return el;
}

/**
 * What this measurement depends on, as a string.
 *
 * Everything that would change the answer: the box, the type, and whether the
 * slides carry a header and a footer -- the last read from the slides
 * themselves, so that the stand-ins used before they exist give way to the
 * real ones. A caller memoises the split under this key, so a deck whose font
 * size is raised is cut again, and a deck that merely gained a word is not.
 */
export function slideGeometryKey(preview, { header = false, footer = false } = {}) {
  if (!preview) return "";
  const style = getComputedStyle(preview);
  const read = (name) => style.getPropertyValue(name).trim();
  const real = (cls) => {
    const el = preview.querySelector(`:scope > html-chunk > .${cls}`);
    return el ? Math.round(cls === "slide-footer" ? footerBox(el) : outerHeight(el)) : "-";
  };
  // --slide-top and the top of the padding belong here with the rest of the
  // geometry: they change how much room a generated slide has, so a key that
  // ignored them would hand back a split measured for the room before.
  return [read("--slide-w"), read("--slide-h"), read("--slide-font"), read("--slide-padding"), read("--slide-pad-top"), read("--slide-top"),
          header ? 1 : 0, footer ? 1 : 0, real("slide-header"), real("slide-footer")].join("|");
}

/**
 * The section, as one piece of HTML per slide.
 *
 * Returns a single piece -- the html it was given -- whenever it cannot do
 * better: no preview to measure in, nothing that looks like a list, or a
 * section that already fits.
 */
export function splitSectionForSlides(html, preview, { header = false, footer = false } = {}) {
  if (!preview || typeof document === "undefined") return [html];

  const box = document.createElement("html-chunk");
  box.dataset.measuring = "1";
  box.style.cssText = "position:absolute;left:-10000px;top:0;visibility:hidden;contain:layout";
  box.innerHTML = html;
  const head = furnitureFor(preview, "slide-header", header);
  const foot = furnitureFor(preview, "slide-footer", footer);
  if (head) box.insertBefore(head, box.firstChild);
  if (foot) box.appendChild(foot);
  preview.appendChild(box);

  try {
    const list = box.querySelector("ol");
    const items = list ? [...list.children] : [];
    if (items.length < 2) return [html];

    const style = getComputedStyle(box);
    const inner =
      box.clientHeight - parseFloat(style.paddingTop || 0) - parseFloat(style.paddingBottom || 0) - outerHeight(head) - footerBox(foot);
    if (!(inner > 0)) return [html];

    const rule = box.querySelector("hr");
    const heading = box.querySelector("h3");
    const listMargins = outerHeight(list) - list.offsetHeight;
    const heights = items.map((li) => outerHeight(li));

    const first = inner - outerHeight(rule) - outerHeight(heading) - listMargins;
    const rest = inner - listMargins;

    // Greedy, and that is the whole algorithm: the items are in a fixed order
    // -- citations are numbered by first use, notes by definition -- so there
    // is nothing to choose, only where to break. An item taller than a whole
    // slide takes a slide of its own and overflows it, which the view already
    // marks; splitting one across two slides would mean cutting a sentence in
    // half between two projections.
    const pages = [];
    let page = [];
    let used = 0;
    items.forEach((li, i) => {
      const budget = pages.length === 0 ? first : rest;
      if (page.length && used + heights[i] > budget) {
        pages.push(page);
        page = [];
        used = 0;
      }
      page.push(i);
      used += heights[i];
    });
    if (page.length) pages.push(page);
    if (pages.length < 2) return [html];

    const section = box.querySelector("section");
    const sectionClass = section?.getAttribute("class") ?? "";
    const listClass = list.getAttribute("class") ?? "";
    const itemHtml = items.map((li) => li.outerHTML);

    return pages.map((indices, n) => {
      const body = indices.map((i) => itemHtml[i]).join("\n");
      // `start` on a continuation: the notes are numbered by the browser from
      // the list itself, so a second list would begin again at one. The
      // bibliography writes its numbers into the items and does not care.
      const start = n === 0 ? "" : ` start="${indices[0] + 1}"`;
      const before = n === 0 && rule ? rule.outerHTML : "";
      const head = n === 0 && heading ? heading.outerHTML : "";
      // A mark for a stylesheet that would want to say something about a
      // continuation; nothing reads it today.
      const open = n === 0 ? `<section class="${sectionClass}">` : `<section class="${sectionClass}" data-continued="1">`;
      return `${before}${open}${head}<ol class="${listClass}"${start}>${body}</ol></section>`;
    });
  } finally {
    box.remove();
  }
}
