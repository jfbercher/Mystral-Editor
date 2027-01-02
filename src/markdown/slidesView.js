/**
 * The slide view: measuring and labelling, and nothing else.
 *
 * Everything structural is already done by the time this runs. In slide mode
 * the preview's render chunks *are* the slides -- `splitTextForSlides` cuts
 * the text where the slides are cut -- so a slide is one `<html-chunk>` and
 * the view is a stylesheet. No node is ever moved: a post-render regrouping
 * would be undone at each keystroke, and re-rendering a cell host would
 * destroy its editor, its output and its attachment to the kernel. What is
 * left for JavaScript is what CSS cannot know.
 *
 * Three things, then:
 *
 *   - the scale. A slide is laid out at its nominal size, 1280x720 by
 *     default, and optically reduced to the width of the pane. That is the
 *     whole point of the view: text wraps as it will wrap on the projector, so
 *     what fits here fits there. A preview that reflowed to the pane would
 *     lie, which is worse than no preview.
 *   - the number, which `::after` reads from an attribute.
 *   - the overflow, which is the question the author actually has. A slide is
 *     a fixed box and a document does not know it is one; the view earns its
 *     place by saying, before the lecture rather than during it, which slides
 *     do not fit.
 */

import { config } from "../config.js";
import { createLaser } from "./slideLaser.js";
import { createFigureZoom, zoomableFrom } from "./slideFigureZoom.js";
import { createSlideInk, inkOnlyMutations } from "./slideInk.js";
import { hidePreviewPopup } from "../utils/previewPopup.js";
import { flushDeferredCellSources } from "./pyodideRunner.js";

const SETTLE_MS = 150;

/**
 * The share of the width that means "back".
 *
 * Three tenths rather than a half. A half reads well written down -- left is
 * back, right is forward -- and badly in a dark room, where a hand reaches
 * for the middle of the screen and means "on". The readers people already
 * use (and every slide app that has zones at all) give back the narrower
 * band for the same reason: going on is what one does twenty times a lecture
 * and going back is what one does twice.
 */
/* The panorama's geometry. At module scope, and exported, because the deck
   exported as a standalone file lays the same grid out with the same numbers;
   see SLIDES_EXPORT_JS in utils/local_utils/mystExport.js. */
export const PANO_GAP = 16;
/** Four at most: past that a thumbnail is too small to recognise. */
export const PANO_MAX_COLS = 4;
/** Below this, a thumbnail is not worth the absence of scrolling. */
export const PANO_MIN_SCALE = 0.18;
/** And above this it is no longer a thumbnail but a slide on its own. */
export const PANO_MAX_SCALE = 0.45;

export const BACK_SHARE = 0.3;

/**
 * The two further zones, offered under `slides.tapZones: full`.
 *
 * The top band opens the panorama, and the same band closes it: a gesture
 * one can undo with the gesture that made it is a gesture one dares use in
 * front of a room. Nothing but a title lives up there.
 *
 * Leaving the talk is the opposite case -- costly, and exactly what a tablet
 * put down carelessly would do -- so it is the bottom *right corner*, where
 * nobody taps to say something, and it takes two taps. A corner rather than
 * the middle of the foot for the same reason: the middle is where a hand
 * rests.
 */
export const TOP_SHARE = 0.15;
export const CORNER_W = 0.2;
export const CORNER_H = 0.15;

/** How long the first tap of a double tap stays armed. */
const DOUBLE_TAP_MS = 600;

/**
 * What a tap at this point means, inside the pane's own rectangle. Pure, and
 * exported for that: the zones are the one part of this worth measuring on
 * its own.
 *
 * @returns {"prev"|"next"|"overview"|"quit"}
 */
export function tapZoneAt(x, y, { left = 0, top = 0, width = 0, height = 0 }, { full = false } = {}) {
  if (!(width > 0) || !(height > 0)) return "next";
  const px = (x - left) / width;
  const py = (y - top) / height;
  // The corner first: it lies inside the "forward" half, and the narrower
  // claim is the one that has to be read first.
  if (full && px > 1 - CORNER_W && py > 1 - CORNER_H) return "quit";
  if (full && py < TOP_SHARE) return "overview";
  return px < BACK_SHARE ? "prev" : "next";
}

/**
 * How large the slides are drawn in the pane, as a multiple of the size that
 * just fits.
 *
 * This is the one thing in the slide view that is *not* a property of the
 * deck, and keeping the two apart is what makes the view trustworthy. The type
 * size changes what fits on a slide and belongs to the document; this changes
 * only how big the picture of the slide is here, and belongs to whoever is
 * looking at it. Enlarging the text instead -- the obvious shortcut -- would
 * make the pane disagree with the projector about what overflows, which is the
 * one thing the view exists to get right.
 *
 * Remembered across sessions, like a pane ratio, because it is a comfort
 * setting and not a decision about the document.
 */
const ZOOM_KEY = "slideZoom";
const ZOOM_MIN = 0.4;
const ZOOM_MAX = 4;
const ZOOM_SNAP = 0.06;

function readZoom() {
  try {
    const z = Number(localStorage.getItem(ZOOM_KEY));
    return Number.isFinite(z) && z >= ZOOM_MIN && z <= ZOOM_MAX ? z : 1;
  } catch {
    return 1;
  }
}

function writeZoom(z) {
  try {
    localStorage.setItem(ZOOM_KEY, String(z));
  } catch {
    // Private windows and blocked storage: the zoom just does not outlive the
    // session, which is no reason to break the gesture.
  }
}

/**
 * A CSS length in pixels of the nominal slide, or the fallback.
 *
 * A slide's own marker -- `% fontSize: 24pt` -- has always accepted a length,
 * since it writes the value straight into a custom property. The deck's
 * settings did not: they went through `Number()`, so `fontSize: 24pt` in the
 * frontmatter was NaN and fell back to the default without a word, while
 * `padding: 2em 3em` beside it was accepted. One name, one unit, two answers
 * depending on where it was written.
 *
 * The value is resolved by the browser and brought back to pixels rather than
 * passed on as written, because this number is arithmetic elsewhere: the deck
 * scale divides by it, and a zoomed figure sizes its caption from it. A
 * relative unit is resolved against 16px, the browser's own reference, and a
 * percentage resolves against nothing and is refused.
 *
 * Results are kept, since this runs on every measure, and a value that cannot
 * be read is reported once rather than on each pass.
 */
const lengthCache = new Map();
function lengthPx(value, fallback, property, label) {
  if (value === undefined || value === null || value === "") return fallback;
  const n = Number(value);
  if (Number.isFinite(n) && n > 0) return n;
  const key = `${property}|${value}`;
  if (lengthCache.has(key)) return lengthCache.get(key) ?? fallback;
  // Refused before the browser is asked, because the browser would answer. A
  // percentage resolves against the probe, not against anything the deck
  // knows -- `50%` came back as 8px, half of a reference the author never
  // wrote -- and a viewport unit resolves against the window, which would
  // make the nominal slide depend on the screen it is read on. That is the
  // one property this box has, and a setting may not take it away.
  let px = /%|\b\d*\.?\d+v(w|h|min|max|i|b)\b/i.test(String(value)) ? NaN : 0;
  const host = document.createElement("div");
  host.style.cssText = "position:absolute;left:-9999px;top:0;visibility:hidden;font-size:16px;width:0;height:0";
  const probe = document.createElement("div");
  host.appendChild(probe);
  try {
    if (px === 0) {
      document.body.appendChild(host);
      probe.style[property] = String(value);
      px = probe.style[property] ? parseFloat(getComputedStyle(probe)[property]) : NaN;
    }
  } catch {
    /* refused below, like any value the browser will not read */
  } finally {
    host.remove();
  }
  const ok = Number.isFinite(px) && px > 0;
  if (!ok) console.warn(`[slides] ${label}: ${JSON.stringify(value)} is not a length this setting can use; keeping ${fallback}px.`);
  lengthCache.set(key, ok ? px : null);
  return ok ? px : fallback;
}

/**
 * Nominal slide geometry.
 *
 * `settings` is what the document resolved -- its own `slides:` block over
 * config.json -- and config is the fallback for the moment before the first
 * render has produced one.
 */
function slideSize(settings) {
  const s = settings ?? config.slides ?? {};
  return {
    furniture: {
      header: s.header ?? "",
      footer: s.footer ?? "",
      headerStyle: s.headerStyle ?? "",
      footerStyle: s.footerStyle ?? "",
    },
    background: s.background ?? "",
    padding: s.padding ?? "",
    // null rather than 0 when unset: 0 is a legitimate answer that a deck may
    // want to write, and the two must not be the same thing here.
    slideTop: Number.isFinite(Number(s.slideTop)) && s.slideTop !== null && s.slideTop !== "" ? Number(s.slideTop) : null,
    captionFontSize: s.captionFontSize ?? "",
    progress: s.progress !== false,
    progressColor: s.progressColor ?? "",
    cutAtHeading: Number(s.cutAtHeading) || 0,
    transition: s.transition ?? "slide",
    transitionMs: Number(s.transitionMs) || 450,
    w: lengthPx(s.width, 1280, "width", "slides.width"),
    h: lengthPx(s.height, 720, "height", "slides.height"),
    // Nominal too, like the rest: the text is sized inside the 1280x720 box
    // and reduced with it, so the setting means the same thing in a half-width
    // panel and on the projector.
    font: lengthPx(s.fontSize, 28, "fontSize", "slides.fontSize"),
    codeFont: lengthPx(s.cellFontSize, 18, "fontSize", "slides.cellFontSize"),
    align: s.verticalAlign === "center" ? "center" : "flex-start",
  };
}

/** The fragment breaks of a slide, which are its direct children. */
function fragmentCount(el) {
  return el.querySelectorAll(":scope > hr.fragment-break").length;
}

/**
 * CSS declarations, as the browser understands them.
 *
 * A round trip through a detached element's `style`: it parses the text,
 * drops whatever it does not recognise, and -- the point of doing it this way
 * -- cannot produce anything that escapes the element it is given to. A stray
 * brace in a frontmatter would otherwise have been a stray brace in a
 * stylesheet, which takes the rest of the stylesheet with it.
 */
function safeCss(decl) {
  const probe = document.createElement("div");
  try {
    probe.style.cssText = String(decl ?? "");
  } catch {
    return "";
  }
  return probe.style.cssText;
}

/**
 * One CSS value, if the browser agrees it is one.
 *
 * A custom property accepts any text, and the declaration that reads it only
 * fails later, when the value turns out to be nonsense -- at which point the
 * property falls back to its inherited value rather than to the fallback
 * written in `var()`. So a typo in a padding would not give the default
 * padding, it would give none at all. Asking the browser first avoids that.
 */
function cssValue(property, value) {
  const probe = document.createElement("div");
  try {
    probe.style[property] = String(value ?? "");
  } catch {
    return "";
  }
  return probe.style[property] ?? "";
}

/**
 * The four sides of a CSS padding shorthand, as the browser reads them.
 *
 * The deck publishes the sides one by one rather than the shorthand it was
 * given. A shorthand written with `var()` is stored as a "pending
 * substitution": its longhands exist with no readable value until the
 * variable is resolved. On its own it still serializes back as the shorthand
 * it came from -- but let a longhand in the same rule override one of its
 * sides, as `padding-top` did to add slideTop, and the four sides no longer
 * come from one declaration. The browser then writes them out one by one,
 * and the three pending ones come out empty: the HTML export, which rebuilds
 * its stylesheet from `rule.cssText`, carried `padding-right: ;` into the
 * file and the exported deck had no margins on three sides. Four longhands
 * fed by four custom properties have nothing left to lose.
 */
function cssPaddingSides(padding) {
  const probe = document.createElement("div");
  try {
    probe.style.padding = String(padding ?? "");
  } catch {
    return null;
  }
  const side = (name) => probe.style[name] || "";
  return { top: side("paddingTop"), right: side("paddingRight"), bottom: side("paddingBottom"), left: side("paddingLeft") };
}

/** A footer template with its placeholders filled. */
/**
 * A header or footer template with its placeholders filled.
 *
 * `{n}`, `{total}`, `{section}` and `{subsection}`. A template that mentions
 * one of the last two on a slide that has none renders *nothing at all*,
 * rather than leaving the punctuation around it stranded -- "Fourier analysis
 * — 3/12" is wanted, and " — 3/12" is not. The rule is coarse and it is
 * predictable, which is worth more here than cleverness about dangling
 * separators.
 *
 * It applies per part, not per line, and that is the way out of its
 * coarseness: a line is three templates filled one by one, so
 * `{section} | | {subsection}` keeps the section at the left end on the
 * slides that open a part, and only the right end goes quiet until the first
 * sub-heading. Written as one part -- `{section} — {subsection}` -- the whole
 * of it waits for both.
 */
function fillTemplate(tpl, n, total, labels, clock) {
  const text = String(tpl ?? "");
  if (!text) return "";
  const section = labels?.section ?? "";
  const subsection = labels?.subsection ?? "";
  if (text.includes("{section}") && !section) return "";
  if (text.includes("{subsection}") && !subsection) return "";
  // A countdown with no length to count down from says nothing, so the part
  // holding it says nothing either -- the same rule as a missing section.
  if (text.includes("{remaining}") && !clock?.remaining) return "";
  return text
    .replace(/\{n\}/g, String(n))
    .replace(/\{total\}/g, String(total))
    .replace(/\{subsection\}/g, subsection)
    .replace(/\{section\}/g, section)
    .replace(/\{time\}/g, clock?.time ?? "")
    .replace(/\{elapsed\}/g, clock?.elapsed ?? "")
    .replace(/\{remaining\}/g, clock?.remaining ?? "");
}

/** Does this deck's furniture ask for something that moves on its own? */
const TICKING = /\{(time|elapsed|remaining)\}/;
const wantsClock = (furniture) => TICKING.test(`${furniture?.header ?? ""} ${furniture?.footer ?? ""}`);

/** mm:ss, and h:mm:ss once there is an hour to show. */
function duration(ms) {
  const sign = ms < 0 ? "-" : "";
  const total = Math.floor(Math.abs(ms) / 1000);
  const s = total % 60;
  const m = Math.floor(total / 60) % 60;
  const h = Math.floor(total / 3600);
  const pad = (v) => String(v).padStart(2, "0");
  return h > 0 ? `${sign}${h}:${pad(m)}:${pad(s)}` : `${sign}${pad(m)}:${pad(s)}`;
}

/**
 * What the clock placeholders read at this instant.
 *
 * `{time}` is the wall clock without its seconds: a speaker glancing at a
 * corner of the slide wants to know whether it is twenty past, not how far
 * into the minute. It is formatted by the platform, so it is 14:20 or 2:20 PM
 * according to where the machine thinks it is.
 *
 * `{elapsed}` counts from the moment the projection started, and `{remaining}`
 * down from `slides.duration` to the same instant -- then past it, negative,
 * which is the number one actually needs at that point. Both are mm:ss, with
 * the hour added when there is one.
 *
 * Before a projection there is nothing to count: elapsed is zero and the
 * countdown is the whole of the time allowed, so the furniture shows what the
 * talk will start from rather than a blank.
 */
function clockValues(startedAt, minutes) {
  const now = Date.now();
  const since = startedAt ? now - startedAt : 0;
  const allowed = Number(minutes) > 0 ? Number(minutes) * 60000 : 0;
  return {
    time: new Date(now).toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" }),
    elapsed: duration(since),
    remaining: allowed ? duration(allowed - since) : "",
  };
}

/**
 * The section and sub-section each slide belongs to, by its position.
 *
 * "Section" is the heading the slides are cut at -- so with
 * `cutAtHeading: 2`, every `##` opens one and the slides that follow belong
 * to it until the next. A deck cut by markers alone has no such level
 * declared, and level 2 is then assumed: it is the level a lecture's parts
 * are written at, and the alternative, taking the `h1`, would name the
 * document on every slide, which says nothing.
 *
 * The sub-section is the level immediately below, and nothing deeper: at the
 * granularity of a deck, a fourth-level heading is a point inside a slide
 * rather than a division of the lecture. A new section clears it, since a
 * sub-section belongs to the section that opened it -- unless the same slide
 * carries both, which is how a part and its first topic start together.
 *
 * Read from the rendered slides rather than from the source, because that is
 * where this pass already is -- and a heading pulled in by an `{include}`
 * counts, as it should.
 */
function sectionsOf(slides, cutAtHeading) {
  const level = Math.max(1, Math.min(6, Number(cutAtHeading) || 2));
  const sectionSel = Array.from({ length: level }, (_, i) => `h${i + 1}`).join(",");
  const subSel = level < 6 ? `h${level + 1}` : null;
  const out = [];
  let section = "";
  let subsection = "";
  for (const el of slides) {
    // A heading inside the slide opens its section: the slide carrying the
    // title belongs to the section it opens, not to the one before it.
    const heading = el.querySelector(sectionSel);
    if (heading) {
      section = headingLabel(heading);
      subsection = "";
    }
    const sub = subSel ? el.querySelector(subSel) : null;
    if (sub) subsection = headingLabel(sub);
    out.push({ section, subsection });
  }
  return out;
}

/**
 * A heading as it reads, number included.
 *
 * `textContent` is not enough. A numbered heading carries its number in a
 * span of its own and the separator between the two -- " - " -- is drawn by
 * CSS, as `::after` content. Pseudo-elements are not text, so the plain
 * reading gave "1Mon titre": the number and the title pushed together with
 * the thing that held them apart missing.
 *
 * The separator is therefore asked of the stylesheet rather than written out
 * here, so that a custom.css changing it changes this too, and so that there
 * is one place where it is decided.
 */
function headingLabel(heading) {
  const num = heading.querySelector(".custom-header-num");
  if (!num) return heading.textContent.trim();

  let separator = " ";
  try {
    const content = getComputedStyle(num, "::after").content;
    if (content && content !== "none" && content !== "normal") separator = content.replace(/^["']|["']$/g, "");
  } catch {
    // No computed style to be had -- the default space is still right.
  }

  const number = num.textContent.trim();
  const rest = heading.textContent.slice(num.textContent.length).trim();
  return rest ? `${number}${separator}${rest}`.replace(/\s+/g, " ").trim() : number;
}

/**
 * A header or footer line, cut into its three parts.
 *
 * `left | middle | right`, positionally and with no special case: two parts
 * are the left and the middle, and an empty one takes no room -- so
 * `Course | | {n}` is the title at one end and the number at the other, and
 * `| {section} |` is a section title alone in the middle.
 *
 * Positional rather than clever. The alternative, "two parts mean the two
 * ends", would read better in the common case and be a rule to remember in
 * every other; writing `| |` says where things go.
 */
function lineParts(template, fill) {
  const text = String(template ?? "");
  if (!text.trim()) return null;
  const parts = text
    .split(/(?<!\\)\|/)
    .slice(0, 3)
    .map((part) => fill(part.replace(/\\\|/g, "|").trim()));
  while (parts.length < 3) parts.push("");
  return parts.some(Boolean) ? parts : null;
}

const LINE_HTML =
  '<span class="slide-line-left"></span><span class="slide-line-middle"></span><span class="slide-line-right"></span>';

/** Write the three parts into a line, touching only what changed. */
function fillLine(el, parts) {
  const spans = [
    el.querySelector(".slide-line-left"),
    el.querySelector(".slide-line-middle"),
    el.querySelector(".slide-line-right"),
  ];
  spans.forEach((span, i) => {
    if (span && span.textContent !== parts[i]) span.textContent = parts[i];
  });
}

/**
 * Give a slide its header and footer, or take them away.
 *
 * Real elements, not pseudo-elements, and not by choice: both pseudo-elements
 * of a slide are already spoken for, and `content` carries a single string --
 * so a footer with something on the left and a page number on the right
 * cannot be written that way at all.
 *
 * Inserting rather than re-rendering is what makes this safe: the cells, the
 * editors and their outputs are untouched. Everything here is idempotent and
 * writes only when the value differs, because this runs inside the pass a
 * mutation observer triggers, and a pass that always wrote would wake itself.
 */
function furnish(el, index, total, s, labels, clock) {
  // A slide may say otherwise for itself, in the commented block under its
  // marker; the renderer put that on the element. An empty string is an
  // answer -- it is how a title slide asks for no header -- so what counts is
  // whether the attribute is there, not whether it has content.
  const own = (key, fallback) => (el.dataset[key] === undefined ? fallback : el.dataset[key]);
  // Header and footer are the same thing: a line in two parts, the left one
  // text and the right one a template. The page number may sit in either, and
  // {section} or {subsection} in any of the four.
  const fill = (tpl) => fillTemplate(tpl, index, total, labels, clock);
  const headerTpl = own("slideHeader", s.header);
  const footerTpl = own("slideFooter", s.footer);
  const headerParts = lineParts(headerTpl, fill);
  const footerParts = lineParts(footerTpl, fill);

  const wantHeader = !!headerParts;
  const wantFooter = !!footerParts;

  let headerEl = el.querySelector(":scope > .slide-header");
  if (wantHeader) {
    if (!headerEl) {
      headerEl = document.createElement("div");
      headerEl.className = "slide-header";
      headerEl.innerHTML = LINE_HTML;
      el.insertBefore(headerEl, el.firstChild);
    } else if (el.firstChild !== headerEl) {
      el.insertBefore(headerEl, el.firstChild);
    }
    fillLine(headerEl, headerParts);
    const css = safeCss(s.headerStyle);
    if (headerEl.getAttribute("style") !== css) headerEl.setAttribute("style", css);
  } else if (headerEl) {
    headerEl.remove();
  }

  let footer = el.querySelector(":scope > .slide-footer");
  if (wantFooter) {
    if (!footer) {
      footer = document.createElement("div");
      footer.className = "slide-footer";
      footer.innerHTML = LINE_HTML;
      el.appendChild(footer);
    } else if (el.lastChild !== footer) {
      el.appendChild(footer);
    }
    fillLine(footer, footerParts);
    const css = safeCss(s.footerStyle);
    if (footer.getAttribute("style") !== css) footer.setAttribute("style", css);
  } else if (footer) {
    footer.remove();
  }

  // The badge in the corner steps aside when the footer carries the number,
  // so it can never be shown twice.
  // The badge in the corner steps aside as soon as the number is shown
  // somewhere else, whichever of the two lines carries it.
  const showsNumber = /\{n\}/.test(String(headerTpl ?? "")) || /\{n\}/.test(String(footerTpl ?? ""));
  if (showsNumber) el.dataset.footerPage = "1";
  else delete el.dataset.footerPage;
}

/**
 * The element that really has the focus.
 *
 * `document.activeElement` stops at a shadow root and returns its host, and
 * this editor lives in one -- so asking the document directly says "the
 * editor" and never "the cell inside it". Each root has to be asked in turn.
 */
function deepActiveElement() {
  let el = document.activeElement;
  while (el?.shadowRoot?.activeElement) el = el.shadowRoot.activeElement;
  return el;
}

/**
 * True when the caret is inside a cell's editor, where the keys must edit.
 *
 * This answered "no" always, for the reason above, and the cost was not what
 * it looked like: Backspace moving to the previous slide is what one notices,
 * but the same fault handed the arrows and -- worst of all -- the space bar
 * to the deck while Python was being typed in front of the room.
 */
function inCellEditor() {
  const el = deepActiveElement();
  return !!(el && el.closest && el.closest(".pyodide-wrapper"));
}

/**
 * True when the caret sits in the document's own editor rather than in the
 * deck or in a cell.
 *
 * While a talk is on screen that is a misplaced caret, whoever put it there,
 * and it is worth naming because it is invisible: the editor is not even
 * shown, and CodeMirror answers the arrows and the space bar by moving a
 * caret nobody can see -- calling preventDefault on the way, which is
 * precisely what tells the deck to keep out.
 */
function inMainEditor(preview) {
  const el = deepActiveElement();
  if (!el || !el.closest) return false;
  // A cell's editor is an editor one can see and meant to be typed in.
  if (el.closest(".pyodide-wrapper") || preview.contains(el)) return false;
  return !!el.closest(".cm-editor");
}

/**
 * Turn `preview` into a strip of slides, and keep it measured.
 * @returns {() => void} a cleanup that undoes everything it set.
 */
export function attachSlideView(
  preview,
  getSettings = () => null,
  { identify = null, onInk = null, savedInk = null, addSlide = null, keepInk = null } = {},
) {
  if (!preview) return () => {};

  /**
   * A preview popup is put away by the pointer leaving what it belongs to, and
   * in a deck the pointer does not move: the slides are changed from the
   * keyboard. So the deck says when what is on screen has changed.
   */
  const dismissPopup = () => hidePreviewPopup(preview.getRootNode());

  let frame = 0;
  let settle = 0;
  let badgeTimer = 0;
  let zoom = readZoom();

  // Presentation state. `slide` is the one being shown, `fragment` how many of
  // its breaks have been passed -- 0 meaning only the part before the first.
  // Cumulative, so revealing never takes anything away.
  let presenting = false;
  // When the projection started, for `{elapsed}` and `{remaining}`; the
  // interval that keeps them moving, and what the last measuring pass needs
  // to refill the furniture without measuring anything again.
  let startedAt = 0;
  let clockTimer = 0;
  let furnitureState = null;
  /** The slide last stamped as current, to tell a move from a redraw. */
  let shownIndex = -1;
  /** And the element it was, to tell both of those from no change at all. */
  let shownElement = null;
  let slide = 0;
  let fragment = 0;

  // The panorama: the whole deck at once, to jump by sight rather than by
  // counting. `from` is where it was opened, which is where Escape goes back
  // to -- leaving by Escape is a change of mind, not a move. `cursor` is the
  // slide the keyboard is on, which the mouse also moves so that pointing and
  // typing never disagree. The cells go on running throughout: a figure being
  // computed while one looks for the next slide is the ordinary case, and
  // suspending it would be a surprise with nothing to gain.
  let panorama = false;
  let panoramaFrom = 0;
  let cursor = 0;
  let panoCols = 1;
  let panoCell = { w: 0, h: 0 };


  // The laser: a pointer with a fading trail, for pointing at and circling
  // things during a projection. Off until `l` asks for it; see slideLaser.js.
  // The two share a palette, so the laser is drawn in the colour and the
  // weight the hand picked for the ink -- one choice, whichever of the two is
  // pointing, and the palette earns its place on a desktop where there is no
  // other way to set either. Only what was chosen by hand counts: a deck that
  // sets `laserColor` or `laserWidth` keeps them until somebody says
  // otherwise. Read afresh on every frame by the laser, so picking a colour
  // or a weight while it is on changes it under the hand. The halo is left
  // alone: it is a multiple of the width and follows on its own.
  let inkRef = null;
  const laser = createLaser(preview, () => {
    const base = getSettings() ?? {};
    const colour = inkRef?.chosenColor?.();
    const weight = inkRef?.chosenWidth?.();
    if (!colour && !(weight > 0)) return base;
    return { ...base, ...(colour ? { laserColor: colour } : {}), ...(weight > 0 ? { laserWidth: weight } : {}) };
  });
  // Ink: the laser's permanent brother. It asks the laser whether it is on,
  // since a hand holding a pen over a slide means one thing at a time.
  /**
   * What is on the slides, kept as something that outlives them.
   *
   * A render replaces the elements of every slide whose text changed, and
   * the ink lives inside those elements -- so what the pen draws is read out
   * as it is drawn, by slide identifier, and laid back after a render that
   * took it away. Without this the ink lasted until the next keystroke in
   * the document, and the companion file was written from nothing.
   */
  let currentInk = null;
  let inkLaid = false;

  /**
   * The strip down each side that always belongs to the deck.
   *
   * It used to be an accident of geometry: a tool refused to act beyond the
   * edge of the slide, so the band around it kept turning the page, and when
   * the slide filled the window -- or the tool did act there -- the way
   * forward simply vanished, differently on each machine. A rule that one
   * relies on in front of a room should be stated. A twentieth of the pane at
   * each side, `slides.ink.margin` to taste, nothing to write on there, and
   * the page turns whatever is in hand. The panorama has no use for it: a
   * thumbnail is chosen by being tapped.
   */
  const navStripShare = () => {
    const asked = Number(getSettings()?.ink?.margin);
    return Number.isFinite(asked) && asked >= 0 && asked < 0.45 ? asked : 0.05;
  };
  const inNavStrip = (ev) => {
    if (!presenting || panorama) return false;
    const share = navStripShare();
    if (!(share > 0)) return false;
    const box = preview.getBoundingClientRect();
    if (!(box.width > 0) || !(box.height > 0)) return false;
    const across = (ev.clientX - box.left) / box.width;
    if (across < share || across > 1 - share) return true;
    // And the band at the top, where a deck that asked for four zones put the
    // panorama. Writing is on by default with a mouse, so that band was
    // taking ink instead of opening -- the click eaten by the stroke it had
    // just laid, which reads as "the tap zones are not taken into account".
    // A deck that asked for that control has already decided the top is a
    // control.
    //
    // The zone answers for its own extent rather than a second number of our
    // own: a band that opens the panorama over part of itself and writes over
    // the rest is how this was discovered.
    if (!zonesApply() || getSettings()?.tapFull !== true) return false;
    return tapZoneAt(ev.clientX, ev.clientY, box, { full: true }) === "overview";
  };

  const ink = createSlideInk(preview, getSettings, {
    // Never in the panorama: a wall of thumbnails is a picture of the talk,
    // not a surface to write on, and a stroke laid there would reappear over
    // whatever slide one landed on. It also ate the click that chooses a
    // slide -- a click that moves nowhere still lays a dot, and the pen
    // answers for the click that follows it. Only the keyboard got out.
    blocked: (ev) => laser.isOn() || panorama || (ev ? inNavStrip(ev) : false),
    onChange: () => {
      currentInk = ink.snapshot("id");
      inkLaid = true;
      publishInk();
    },
    // A rectangle that caught something offers what one does with it. Copy
    // leaves it where it is; delete takes it away and keeps it, so the same
    // long press that pastes is also the way to put it back.
    onPicked: (what) => {
      if (!what) return void closePickMenu();
      openPickMenu(what, [
        ["Copy", () => (ink.copySelection(), closePickMenu())],
        ["Delete", () => (ink.cutSelection(), closePickMenu())],
      ]);
    },
    // A press held on empty slide, with something taken.
    onOffer: ({ chunk, at, x, y }) => {
      openPickMenu({ left: x, top: y, bottom: y }, [["Paste", () => (ink.pasteAt(chunk, at), closePickMenu())]]);
    },
  });
  inkRef = ink;

  // A figure, full screen, while the deck is being shown: see
  // slideFigureZoom.js. It answers for itself once it is open -- its own
  // click and its own keys -- so nothing below has to know about it.
  const figureZoom = createFigureZoom(preview);

  const badge = document.createElement("div");
  badge.className = "slide-zoom-badge";
  badge.hidden = true;
  preview.appendChild(badge);

  const flashBadge = () => {
    // A full re-render empties the pane, badge included, so it is put back
    // rather than assumed to be there.
    if (!badge.isConnected) preview.appendChild(badge);
    badge.textContent = `${Math.round(zoom * 100)}%`;
    // Placed in viewport coordinates: inside a scrolling pane an absolutely
    // positioned badge would slide away with the content, and it is only on
    // screen for a second.
    const rect = preview.getBoundingClientRect();
    badge.style.left = `${rect.right - 16}px`;
    badge.style.top = `${rect.top + 16}px`;
    badge.hidden = false;
    clearTimeout(badgeTimer);
    badgeTimer = setTimeout(() => {
      badge.hidden = true;
    }, 1100);
  };

  // A slide whose header says `hidden` is not one: it keeps its place in the
  // document and in the preview, but the deck walks past it. Filtered here and
  // not merely hidden in CSS, or it would still be a stop on the way.
  const slides = () => [...preview.querySelectorAll(":scope > html-chunk:not([data-slide-hidden])")];


  const measure = () => {
    frame = 0;
    const slideDuration = getSettings()?.duration ?? 0;
    const { w, h, font, codeFont, align, furniture, background, padding, slideTop, captionFontSize, transition, transitionMs, cutAtHeading, progress, progressColor } =
      slideSize(getSettings());
    if (preview.dataset.slideTransition !== transition) preview.dataset.slideTransition = transition;
    preview.style.setProperty("--slide-anim-time", `${transitionMs}ms`);
    const style = getComputedStyle(preview);
    const inner = preview.clientWidth - parseFloat(style.paddingLeft || 0) - parseFloat(style.paddingRight || 0);
    // A scale of 0 would collapse every box and, worse, make the overflow test
    // below meaningless. Before the pane has been laid out, leave the last
    // value alone.
    if (inner <= 0) return;

    preview.style.setProperty("--slide-w", `${w}px`);
    preview.style.setProperty("--slide-h", `${h}px`);
    preview.style.setProperty("--slide-font", `${font}px`);
    preview.style.setProperty("--slide-code-font", `${codeFont}px`);
    preview.style.setProperty("--slide-align", align);
    // Centred, the free space is shared between the header's bottom margin and
    // the footer's top one, so the content sits in the middle while the two
    // stay at their edges -- and that margin is itself the gap under the
    // header. Flush to the top there is no free space to share, so the gap
    // has to be given: without it the first line of the slide sat directly
    // against the header's rule.
    preview.style.setProperty("--slide-header-push", align === "center" ? "auto" : "0.7em");
    if (background) preview.style.setProperty("--slide-bg", background);
    else preview.style.removeProperty("--slide-bg");

    const pad = cssValue("padding", padding);
    const sides = pad ? cssPaddingSides(pad) : null;
    if (pad && sides) {
      // The shorthand stays published for custom stylesheets that read it,
      // but the slide itself is laid out from the four sides below: they are
      // read back from the same probe that validated the shorthand, so the
      // five values cannot disagree about what "2em 3em" or "0" means.
      preview.style.setProperty("--slide-padding", pad);
      preview.style.setProperty("--slide-pad-top", sides.top || "48px");
      preview.style.setProperty("--slide-pad-right", sides.right || "56px");
      preview.style.setProperty("--slide-pad-bottom", sides.bottom || "48px");
      preview.style.setProperty("--slide-pad-left", sides.left || "56px");
    } else {
      for (const name of ["--slide-padding", "--slide-pad-top", "--slide-pad-right", "--slide-pad-bottom", "--slide-pad-left"])
        preview.style.removeProperty(name);
    }
    if (slideTop !== null) preview.style.setProperty("--slide-top", `${slideTop}px`);
    else preview.style.removeProperty("--slide-top");
    // Empty leaves the document's own caption size in place rather than
    // writing one: the deck says nothing, so the page's answer stands.
    const captionFont = cssValue("fontSize", captionFontSize);
    if (captionFont) preview.style.setProperty("--caption-font", captionFont);
    else preview.style.removeProperty("--caption-font");
    // How far through the deck one is, as the background of the header or the
    // footer. A flag and a colour here; the proportion itself is written with
    // the current slide below, since that is when it changes.
    if (progress) preview.dataset.slideProgress = "1";
    else delete preview.dataset.slideProgress;
    if (progressColor) preview.style.setProperty("--slide-progress-color", progressColor);
    else preview.style.removeProperty("--slide-progress-color");
    if (presenting) {
      // Projecting: one slide, as large as the display allows. The zoom does
      // not apply -- there is nothing to zoom towards once the slide fills the
      // screen -- and *both* dimensions have to fit, which is why this is not
      // the editing formula with a different number in it.
      const box = getComputedStyle(preview);
      const innerH = preview.clientHeight - parseFloat(box.paddingTop || 0) - parseFloat(box.paddingBottom || 0);
      // The window the browser reports and the window one can see are not the
      // same on a tablet: the toolbar is drawn over the layout viewport, so a
      // pane fixed to its edges is taller than the glass and the bottom of
      // the slide sits behind the bar until something else triggers a
      // measure. visualViewport is what is actually visible.
      //
      // Only while it is not pinched. A pinch shrinks the visual viewport on
      // purpose, and following it would shrink the slide to match -- the
      // slide would run away from the fingers trying to enlarge it.
      const vv = window.visualViewport;
      const seen = vv && vv.scale <= 1.01 ? { w: Math.min(inner, vv.width), h: Math.min(innerH, vv.height) } : { w: inner, h: innerH };
      preview.style.setProperty("--slide-scale", String(Math.max(0.05, Math.min(seen.w / w, seen.h / h))));
    } else {
      // Editing: fit the width, then the viewer's zoom on top. Above 1 the
      // slide is wider than the pane and the pane scrolls, which is the point.
      // One pixel shy of the exact fit, so that at 100% the pane does not grow
      // a horizontal scrollbar over a rounding error.
      preview.style.setProperty("--slide-scale", String(Math.min(1, (inner - 1) / w) * zoom));
    }

    // Centred content that overflows spills out of *both* ends of the box, and
    // `scrollHeight` only counts what spills downwards -- so a centred slide
    // would under-report, and the one thing the view must get right is exactly
    // this. The boxes are therefore measured flush to the top and put back,
    // which costs one extra reflow in a pass that is already debounced.
    const centred = align === "center";
    if (centred) preview.classList.add("measuring-slides");

    const all = slides();
    const sections = sectionsOf(all, cutAtHeading);
    // Kept for the clock tick below, which refills the same furniture a second
    // later without redoing any of this.
    furnitureState = { furniture, sections, duration: slideDuration };
    startClock(furniture);
    const clock = clockValues(startedAt, slideDuration);
    /**
     * What a slide's own box says about it: whether it overflows, and how far
     * its footer has been carried out of the frame.
     *
     * Nothing is read from a slide that is not laid out, and that guard is
     * the whole of a bug worth recording. While a deck is being presented
     * every slide but the current one is `display: none`, where `offsetTop`,
     * `offsetHeight` and `clientHeight` are all zero -- and the computed
     * padding is not. The formula below then reads as `0 + 0 - (0 - padding)`
     * and reports the padding as an overflow: measured in Chromium at a
     * 22-pixel bottom padding, a pull of exactly 22 pixels, about a line of
     * slide text. The slide shown next carried it and drew its footer over
     * its own last line, until the clock's next tick mutated the furniture,
     * woke the observer and brought a pass in which that slide was visible.
     * Which is exactly how it was reported: right on arriving in the deck,
     * wrong while navigating with the arrows, and right again a second later.
     *
     * A hidden slide therefore keeps what it measured when it was last
     * laid out, which is still true of it: being hidden changed no geometry.
     */
    const gauge = (el) => {
      if (!el.clientHeight) return;
      // scrollHeight against clientHeight on the box itself: the box has a
      // fixed height and hides what spills, so the difference is exactly what
      // the audience would not see. Two pixels of tolerance, because a border
      // and a sub-pixel line height are not an overflow.
      const spill = el.scrollHeight - el.clientHeight;
      const over = spill > 2;
      if (over) el.dataset.slideOverflow = "1";
      else delete el.dataset.slideOverflow;

      // The footer belongs to the slide's frame, so a slide too full must not
      // carry it out of the box with the page number on it.
      //
      // How far it has been carried is measured on the footer itself rather
      // than worked out from the box. The first attempt took the spill above
      // -- scrollHeight minus clientHeight -- which assumes that figure
      // counts the bottom padding and the whole of what hangs below: true in
      // Chromium, and not in the engine the application runs on, where the
      // footer came back too low or not at all. offsetTop and offsetHeight
      // say where the element is, in layout pixels that neither the slide's
      // scale nor the pull itself disturbs, so there is nothing left to
      // assume and no feedback loop either.
      //
      // Set on the slide and not on the footer, though the footer is what
      // reads it: `furnish` writes the footer's whole style attribute from
      // the template, and it runs again on every tick of a clock in the
      // furniture -- once a second, without measuring anything. A pull
      // written there lasted until the next tick and the footer then left
      // the slide again, which is the bug this line is replacing. A custom
      // property inherits, so the slide can carry it and nothing rewrites
      // the slide's own attribute between two renders.
      const footer = el.querySelector(":scope > .slide-footer");
      if (footer) {
        const padBottom = parseFloat(getComputedStyle(el).paddingBottom) || 0;
        const past = footer.offsetTop + footer.offsetHeight - (el.clientHeight - padBottom);
        el.style.setProperty("--slide-footer-pull", past > 1 ? `${Math.round(past)}px` : "0px");
      }
    };

    all.forEach((el, i) => {
      el.dataset.slideIndex = String(i + 1);
      el.dataset.slideTotal = String(all.length);
      furnish(el, i + 1, all.length, furniture, sections[i], clock);
      gauge(el);
    });

    if (centred) preview.classList.remove("measuring-slides");

    // The panorama is laid out here rather than when it opens, so a window
    // resized while it is up re-flows like everything else.
    if (panorama) layoutPanorama(all.length, w, h);

    // Which slide is showing, and how much of it. Attributes rather than
    // inline styles, because what they drive is a stylesheet: everything
    // except the current slide is hidden, and inside it everything past the
    // last passed break is made invisible -- invisible, not removed, so the
    // layout does not shift under the audience as a list is uncovered.
    all.forEach((el, i) => {
      if (presenting && i === slide) {
        // Written only when it changes. Re-stamping it would restart the
        // entrance animation on every pass -- including the one a fragment
        // reveal triggers, which would replay the whole slide each time a
        // line is uncovered.
        if (el.dataset.slideCurrent !== "1") el.dataset.slideCurrent = "1";
        // Moved to, merely redrawn, or neither? Three cases, where there
        // used to be two.
        //
        // A different index is a move, and the entrance plays. The same
        // index on a *different* element is a redraw of the slide one is
        // already on -- running a cell clears the {eval} cache and rebuilds
        // the document -- and must not replay the entrance in front of an
        // audience: that is what the mark is for, the stylesheet turning the
        // animation off where it is set.
        //
        // The same index on the same element is neither: a pass that
        // something else asked for. Stamping it there cut the transition in
        // flight, since turning the animation off is exactly what the mark
        // does -- and a visible figure in a cell was enough to bring that
        // pass about, the mutation it causes waking the observer 150ms into
        // a 450ms transition. A folded output never did, which is how it was
        // reported. So nothing is written in that case and the attribute is
        // left exactly as it is.
        if (shownIndex !== i) delete el.dataset.slideStill;
        else if (shownElement !== el) el.dataset.slideStill = "1";
        shownIndex = i;
        shownElement = el;
        el.dataset.fragment = String(fragment);
        // The share of the deck already shown, as a bare number: CSS can read
        // `n` and `N` from the slide's attributes but cannot divide one by
        // the other, so the division is done here. On the preview rather than
        // on the slide, because one slide shows at a time and the rules that
        // read it are the preview's own -- and because a chunk's style
        // attribute is rewritten wholesale at each render, which would carry
        // this away with it.
        preview.style.setProperty("--slide-progress", String((i + 1) / all.length));
      } else {
        delete el.dataset.slideCurrent;
        delete el.dataset.fragment;
      }
    });

    // The slide just brought forward was hidden while the pass above
    // measured, since it is this very pass that shows it. Now that it is
    // laid out it is asked again -- one forced reflow per change of slide,
    // against a footer that would otherwise sit a line too high until
    // something else happened to trigger a pass.
    if (presenting && all[slide]) gauge(all[slide]);
  };

  /**
   * The furniture, refilled where it stands.
   *
   * A clock that only moved when something else did would be wrong most of
   * the time, and a full measuring pass every second to move two digits would
   * be absurd -- it lays out every slide and tests each for overflow. So the
   * tick refills the lines from the last pass's own figures: `fillLine` writes
   * only what changed, so a minute where nothing moves costs a few string
   * comparisons.
   *
   * Every second, and only while a template asks for something that moves. A
   * deck whose header is a title and a page number never starts it.
   */
  const tickClock = () => {
    if (!furnitureState) return;
    const all = slides();
    const clock = clockValues(startedAt, furnitureState.duration);
    all.forEach((el, i) => furnish(el, i + 1, all.length, furnitureState.furniture, furnitureState.sections[i], clock));
  };

  const startClock = (furniture) => {
    const wanted = wantsClock(furniture);
    if (wanted === Boolean(clockTimer)) return;
    if (!wanted) {
      clearInterval(clockTimer);
      clockTimer = 0;
      return;
    }
    clockTimer = setInterval(tickClock, 1000);
  };

  /** What the deck's own machinery cost, for the panel slides.inkDebug shows. */
  const deckStats = { measures: 0, measureMs: 0, mutations: 0, resizes: 0, worstFrame: 0 };

  const schedule = () => {
    if (frame) return;
    frame = requestAnimationFrame(() => {
      const started = performance.now();
      measure();
      deckStats.measures += 1;
      deckStats.measureMs += performance.now() - started;
    });
  };

  // A cell's figure arrives long after the render that made room for it, and
  // an image after its own load. Measuring once would report an overflow that
  // is no longer there, or miss one that just appeared, so the pass is redone
  // a moment after the DOM settles.
  const settled = () => {
    clearTimeout(settle);
    settle = setTimeout(schedule, SETTLE_MS);
  };

  // ── Presenting ────────────────────────────────────────────────────────────

  const slideCount = () => slides().length;

  /** The slide nearest the top of the pane: where "present" starts from. */
  const slideInView = () => {
    const all = slides();
    const top = preview.getBoundingClientRect().top;
    let best = 0;
    let bestGap = Infinity;
    all.forEach((el, i) => {
      const gap = Math.abs(el.getBoundingClientRect().top - top);
      if (gap < bestGap) {
        bestGap = gap;
        best = i;
      }
    });
    return best;
  };

  /**
   * The grid: how many columns, and how small a slide has to be drawn.
   *
   * The number of columns is the one that makes the thumbnails largest while
   * still showing the whole deck, up to four. Past four a slide stops being
   * readable and the grid stops being useful -- one reads the titles to find
   * a slide, and a wall of stamps answers nothing. A long deck therefore
   * scrolls, which it would have to do anyway.
   *
   * Scaled rather than resized, like everything else here: a slide is laid
   * out at its nominal size and reduced optically, so a thumbnail is the
   * slide and not an approximation of it.
   */
  const layoutPanorama = (n, w, h) => {
    const availW = Math.max(240, preview.clientWidth - 2 * PANO_GAP);
    const availH = Math.max(240, preview.clientHeight - 2 * PANO_GAP);
    const byWidth = (c) => (availW - PANO_GAP * (c - 1)) / (c * w);
    let cols = 1;
    let scale = 0;
    for (let c = 1; c <= Math.min(PANO_MAX_COLS, Math.max(1, n)); c++) {
      const rows = Math.ceil(n / c);
      // Capped here rather than at the end, so that two arrangements which
      // both reach the ceiling are judged on what distinguishes them: with
      // `>=`, the wider one wins, and two slides stand side by side instead
      // of one above the other.
      const s = Math.min(PANO_MAX_SCALE, byWidth(c), (availH - PANO_GAP * (rows - 1)) / (rows * h));
      if (s >= scale) {
        scale = s;
        cols = c;
      }
    }
    // A deck too long to fit at a size worth looking at: stop trying to fit
    // it. Showing all ninety slides at once sounds like the point of the view
    // and is not -- one reads the titles to find a slide, and ninety stamps
    // answer nothing. The widest grid, as large as the width allows, and the
    // rest is a scroll away.
    if (scale < PANO_MIN_SCALE) {
      cols = Math.min(PANO_MAX_COLS, Math.max(1, n));
      scale = byWidth(cols);
    }
    scale = Math.max(0.08, Math.min(PANO_MAX_SCALE, scale));
    panoCols = cols;
    panoCell = { w: w * scale, h: h * scale };
    preview.style.setProperty("--pano-cols", String(cols));
    preview.style.setProperty("--pano-scale", String(scale));
    preview.style.setProperty("--pano-gap", `${PANO_GAP}px`);
  };

  /** Which thumbnail the keyboard is on, and keeping it in sight. */
  const markCursor = () => {
    const all = slides();
    cursor = Math.max(0, Math.min(all.length - 1, cursor));
    all.forEach((el, i) => {
      if (i === cursor) el.dataset.panoCursor = "1";
      else delete el.dataset.panoCursor;
    });
    // Computed rather than asked of the element: a thumbnail is a scaled
    // slide, so its layout box is still 1280 by 720 and scrollIntoView would
    // aim at that box rather than at what is on screen.
    if (!panoCell.h) return;
    const row = Math.floor(cursor / panoCols);
    const top = PANO_GAP + row * (panoCell.h + PANO_GAP);
    const bottom = top + panoCell.h;
    if (top < preview.scrollTop) preview.scrollTop = Math.max(0, top - PANO_GAP);
    else if (bottom > preview.scrollTop + preview.clientHeight) preview.scrollTop = bottom - preview.clientHeight + PANO_GAP;
  };

  const enterPanorama = () => {
    if (!presenting || panorama) return;
    // The panorama is for finding a slide, not for pointing at one: a laser
    // left on would draw over the thumbnails and swallow the click that
    // chooses one.
    laser.off();
    panorama = true;
    panoramaFrom = slide;
    cursor = slide;
    dismissPopup();
    preview.classList.add("panorama");
    schedule();          // measure() lays the grid out, and keeps it on resize
    // After that pass, not before it: bringing the cursor into view needs the
    // cell size the pass computes, and a deck opened at its fortieth slide
    // should not open on its first.
    requestAnimationFrame(() => markCursor());
  };

  /**
   * Leave the panorama. `target` is the slide to land on; `null` means the
   * one it was opened from, which is what Escape asks for.
   *
   * Landing somewhere else counts as a move, so the slide plays its entrance:
   * `shownIndex` still holds the slide one left, and the stylesheet reads the
   * difference by itself.
   */
  const leavePanorama = (target) => {
    if (!panorama) return;
    panorama = false;
    preview.classList.remove("panorama");
    preview.style.removeProperty("--pano-cols");
    preview.style.removeProperty("--pano-scale");
    preview.style.removeProperty("--pano-gap");
    for (const el of slides()) delete el.dataset.panoCursor;
    preview.scrollTop = 0;
    const to = target == null ? panoramaFrom : target;
    if (to !== slide) {
      preview.dataset.slideDir = to > slide ? "next" : "prev";
      slide = to;
      // A slide one has just chosen by sight is shown whole, not at the
      // fragment count of the slide one happened to be on.
      fragment = 0;
    }
    schedule();
  };

  const go = (dir) => {
    // A selection belongs to the slide it was made on, and so does its menu.
    ink.dropSelection();
    closePickMenu();
    const all = slides();
    if (!all.length) return;
    // Which way the deck is moving, so a slide comes in from the side one is
    // going towards and goes back the way it came.
    preview.dataset.slideDir = dir > 0 ? "next" : "prev";
    dismissPopup();
    if (dir > 0) {
      if (fragment < fragmentCount(all[slide])) fragment += 1;
      else if (slide < all.length - 1) {
        slide += 1;
        fragment = 0;
      }
    } else {
      if (fragment > 0) fragment -= 1;
      else if (slide > 0) {
        slide -= 1;
        // Coming back to a slide shows it as it was left: fully revealed.
        fragment = fragmentCount(all[slide]);
      }
    }
    schedule();
  };

  /**
   * Whether the deck's pane is what the browser is showing fullscreen.
   *
   * `document.fullscreenElement` cannot answer that question here. The editor
   * lives in a shadow root, and the specification retargets: for an element of
   * a shadow tree the document reports its *host* -- the tab's container --
   * and never the element itself. So `document.fullscreenElement === preview`
   * was false at the very moment the pane went fullscreen, the guard below
   * read that as somebody else taking the screen, and it stopped the
   * presentation it had just started. What was left looked like a half
   * presentation: the window fullscreen, the deck scrolling, the play button
   * back, the keys dead. A second click then worked, the container being
   * fullscreen already, so the second request changed nothing and no event
   * came to undo it.
   *
   * The shadow root answers for its own tree, so it is asked first. An
   * ancestor counts as ours -- the host is precisely what the document
   * reports -- and so does a descendant: a figure opened fullscreen from a
   * cell is inside the pane, not somebody else's window.
   */
  const previewIsFullscreen = () => {
    const root = preview.getRootNode();
    const el = (root instanceof ShadowRoot ? root.fullscreenElement : null) ?? document.fullscreenElement;
    if (!el) return false;
    return el === preview || el.contains(preview) || preview.contains(el) || (root instanceof ShadowRoot && el === root.host);
  };

  const startPresenting = (from = slideInView()) => {
    presenting = true;
    // The keyboard, taken back from whoever was typing.
    //
    // The keys are read on the document, but the first reader wins: a code
    // editor with the focus consumes an arrow and a space bar before this
    // view is asked, and the guard above -- "already dealt with by whoever
    // had the focus" -- then declines them, exactly as it should. Starting a
    // talk by clicking the button moved the focus by itself and hid this;
    // starting one from a link left the caret in the editor, and a
    // projection answered `q` and nothing else. The pane takes the focus, so
    // the deck is what the keyboard is talking to.
    document.activeElement?.blur?.();
    preview.setAttribute("tabindex", "-1");
    preview.focus?.({ preventScroll: true });
    // Only when the deck asked for it; see startProbe.
    startProbe();
    startPenButton();
    // `slides.ink.pen` used to mean "a pen writes without being asked", which
    // is how the pen came to ignore the palette entirely. It now says what it
    // always meant in practice: the talk opens with the pen ready. Turning it
    // off in the palette is then a real answer, and the deck that wants a
    // projection nobody can write on by accident says `pen: false`.
    useTool(ink.style().pen === false ? "none" : "write");
    dismissPopup();
    slide = Math.max(0, Math.min(from, slideCount() - 1));
    fragment = 0;
    preview.dataset.slideDir = "next";
    preview.classList.add("presenting");
    // Asked for, not relied on. The class above already makes the pane cover
    // the window, so a browser that refuses the request -- or a gesture it
    // does not consider a user action -- still gives a clean projection
    // rather than nothing.
    preview.requestFullscreen?.().catch(() => {});
    // The talk starts here. Re-entering a deck starts it again, which is what
    // a second run of the same lecture wants; `r` resets it mid-talk.
    startedAt = Date.now();
    schedule();
  };

  const stopPresenting = () => {
    // Fullscreen can end from outside -- the system gesture, another window --
    // and the panorama must not outlive the presentation it belongs to. Back
    // to the slide it was opened from, since no choice was made.
    if (panorama) leavePanorama(null);
    // The laser belongs to the projection, not to the editor.
    // And the tool in hand too -- a click in the editor is a click. The
    // strokes themselves stay on their slides, so stepping out of the talk
    // and back in does not cost what was written.
    useTool("none");
    // Not a focus stop any more: the pane took it for the talk's keyboard.
    preview.removeAttribute("tabindex");
    nameAnnotatedSlides();
    // And written down, here rather than on a timer: a talk is left by a
    // double tap in a corner, and what was drawn a second earlier has to
    // survive that. Named first, so the slides it is filed under are the
    // ones the document now carries.
    keepInk?.();
    stopPenButton();
    stopProbe();
    presenting = false;
    // Leaving the deck forgets where we were, so re-entering plays the
    // entrance of the slide one comes back to, as it should.
    shownIndex = -1;
    shownElement = null;
    dismissPopup();

    /**
     * Undressing the pane, which happens once the window has really left
     * fullscreen and not before.
     *
     * Done first, it showed the scrolling deck inside a window that was still
     * fullscreen for as long as the system's animation lasts -- the half
     * presentation of the bug this comes from, played backwards. Leaving
     * fullscreen is asynchronous, so this waits for it.
     *
     * Once only, whichever comes first: the exit resolving, or a second. A
     * promise that never settles must not leave the pane dressed for a
     * projection that is over.
     */
    let undone = false;
    const unstyle = () => {
      if (undone) return;
      undone = true;
      preview.classList.remove("presenting");
      // The cells held back what their `:params:` controls wrote while the deck
      // was up, so that turning a knob would not rebuild the slide in front of
      // the audience. The class is gone, so they may write now -- one edit per
      // cell that changed, and the re-render that follows is nobody's business
      // any more.
      // Every cell inside this preview, which is this document's: the helper
      // is given no owner and skips what is not in the DOM here.
      flushDeferredCellSources(preview);
      schedule();
      // Leave the audience's slide under the author's eyes rather than wherever
      // the pane happened to be scrolled before.
      slides()[slide]?.scrollIntoView({ block: "start" });
      // And the source with it. The two panes are kept in step while the deck is
      // being prepared, but not while it is being shown: everything but the
      // current slide is hidden, so the preview has no height to speak of and
      // the sync reads it as the end of the document -- which is where the
      // source was found on coming back. The slide that was on screen is
      // announced instead, and the sync puts the source on its first line.
      preview.dispatchEvent(new CustomEvent("mystral-slides-exit", { detail: { index: slide } }));
    };

    let leaving = null;
    if (previewIsFullscreen()) {
      try {
        leaving = document.exitFullscreen?.();
      } catch {
        leaving = null;
      }
    }
    if (leaving?.then) {
      // Three signals for one moment, and the earliest wins -- `unstyle` runs
      // once whoever calls it. The promise is the accurate one but it resolves
      // at the end of the system's animation, and the browser is out of
      // fullscreen before that: the pane then covers an ordinary window for a
      // few frames, which is the same seam one step smaller. The event usually
      // comes first, so it is listened for as well; the timer is the floor.
      document.addEventListener("fullscreenchange", unstyle, { once: true });
      leaving.then(unstyle, unstyle);
      setTimeout(unstyle, 1000);
    } else {
      unstyle();
    }
  };

  const onKey = (ev) => {
    if (!presenting) return;
    if (ev.repeat) return;

    // The panorama first, and alone: while it is up it is what the keys act
    // on, including the two a presenter remote sends -- which there move the
    // cursor, the nearest thing to what the hand means by them.
    if (panorama) {
      const n = slideCount();
      const move = (d) => {
        cursor = Math.max(0, Math.min(n - 1, cursor + d));
        markCursor();
      };
      const act = {
        Escape: () => leavePanorama(null),
        // `q` is accepted wherever Escape is, and does what Escape does: here,
        // leave the panorama rather than the talk. A key that quit two things
        // depending on where it was pressed would be worse than one that
        // quits one of them at a time.
        q: () => leavePanorama(null),
        Q: () => leavePanorama(null),
        // The key that opened it closes it, and on the same terms as Escape:
        // back where one came from. A toggle is worth having on its own, and
        // here it is also the way out that does not depend on the browser --
        // Escape is the key fullscreen keeps for itself.
        o: () => leavePanorama(null),
        O: () => leavePanorama(null),
        Enter: () => leavePanorama(cursor),
        " ": () => leavePanorama(cursor),
        ArrowRight: () => move(1),
        ArrowLeft: () => move(-1),
        PageDown: () => move(1),
        PageUp: () => move(-1),
        ArrowDown: () => move(panoCols),
        ArrowUp: () => move(-panoCols),
        Home: () => move(-n),
        End: () => move(n),
      }[ev.key];
      // Everything else is swallowed rather than passed on: the deck is not
      // being presented at this moment, it is being looked through.
      if (act) {
        ev.preventDefault();
        act();
      }
      return;
    }

    // PageUp and PageDown first, and unconditionally: that is what every
    // presenter remote sends, and a remote has to keep working while the
    // caret sits in a cell -- which is the whole point of being able to type
    // Python in front of the room. Before the guard below, too: a cell's
    // editor binds those keys for paging and would otherwise swallow the
    // remote.
    if (ev.key === "PageDown") return void (ev.preventDefault(), go(1));
    if (ev.key === "PageUp") return void (ev.preventDefault(), go(-1));

    const inCell = inCellEditor();

    // The caret left behind in the document, which happens when the talk was
    // opened by something other than a hand: a deck reached by a link, with
    // `?mode=show`, is presented as soon as its first slide exists, and the
    // document then finishes loading and puts the caret back where a document
    // belongs. The focus is taken here, on the key itself, rather than trusted
    // to the moment the talk opened -- that moment has no way of knowing what
    // will happen after it. The key that found the caret misplaced is acted on
    // rather than spent, since it was never the editor's to answer.
    const strayCaret = !inCell && inMainEditor(preview);
    if (strayCaret) {
      document.activeElement?.blur?.();
      preview.focus?.({ preventScroll: true });
    }

    // Already dealt with by whoever had the focus, or by whatever was on top:
    // a cell's editor and the figure viewer both call preventDefault on the
    // keys they use. A second guard, resting on a different fact than the
    // first -- knowing *that* a key was consumed needs nothing of where the
    // caret is, so it holds where asking the focus would mislead. The tab
    // manager's own global shortcuts are written the same way.
    if (ev.defaultPrevented && !strayCaret) return;

    if (ev.key === "Escape" && !inCell) return void (ev.preventDefault(), stopPresenting());

    // The arrows and the space bar navigate -- except inside a cell, where
    // they must edit. This exception is the one that decides whether the mode
    // is pleasant or unbearable, and it costs one test.
    if (inCell) return;
    if (ev.key === "ArrowRight" || ev.key === "ArrowDown" || ev.key === " " || ev.key === "Enter") {
      ev.preventDefault();
      go(1);
    } else if (ev.key === "ArrowLeft" || ev.key === "ArrowUp" || ev.key === "Backspace") {
      ev.preventDefault();
      go(-1);
    } else if (ev.key === "Home") {
      ev.preventDefault();
      slide = 0;
      fragment = 0;
      schedule();
    } else if (ev.key === "End") {
      ev.preventDefault();
      slide = Math.max(0, slideCount() - 1);
      fragment = fragmentCount(slides()[slide] ?? preview);
      schedule();
    } else if (ev.key === "o" || ev.key === "O") {
      // `o` for overview, and here rather than above because a letter typed
      // into a cell is a letter: the guard on the editor has already run.
      ev.preventDefault();
      enterPanorama();
    } else if (ev.key === "r" || ev.key === "R") {
      // The timer back to zero, for a talk that starts late or a question
      // session one wants to time separately.
      ev.preventDefault();
      startedAt = Date.now();
      tickClock();
    } else if (ev.key === "l" || ev.key === "L") {
      // `l` for laser, under the same guard and for the same reason.
      ev.preventDefault();
      pickTool("laser");
    } else if (ev.key === "a" || ev.key === "A") {
      // `a` for annotate. A pen writes without asking for it; this is what
      // lets a mouse or a finger write too, on a machine with no pen and for
      // the speaker who would rather draw with a thumb than point with one.
      ev.preventDefault();
      toggleInk();
    } else if (ev.key === "z" || ev.key === "Z") {
      // The last stroke of this slide, taken back. Held down, it unwinds the
      // slide one stroke at a time, which is what a hand expects of undo.
      ev.preventDefault();
      ink.undo(slides()[slide] ?? null);
    } else if (ev.key === "e" || ev.key === "E") {
      // The slide wiped, when a diagram has been talked through and the next
      // point starts on a clean one. Only this slide: `e` in the middle of a
      // talk must never be able to cost the whole deck.
      ev.preventDefault();
      ink.clearSlide(slides()[slide] ?? null);
    } else if (ev.key === "q" || ev.key === "Q") {
      // `q` for quit, beside Escape rather than instead of it: Escape is the
      // key the interface announces, and `q` is the one a hand that has quit a
      // hundred pagers reaches for. Under the cell guard, with the other
      // letters -- a `q` typed into a cell is a letter, and leaving the talk
      // in the middle of a word would be the worst of the three.
      ev.preventDefault();
      stopPresenting();
    }
  };

  /**
   * A panel of numbers over the projection, when a deck asks for it with
   * `slides.inkDebug: true`.
   *
   * A tablet has no console, and writing on a slide is something one can only
   * judge there. The panel is the instrument: it says whether the pen's
   * events arrive at all, whether a stroke was refused and for what, and what
   * the deck's own machinery is doing between two letters. It costs nothing
   * when the setting is absent, which is the normal case.
   */
  /**
   * The button a tablet needs, since `a` asks for a keyboard.
   *
   * An Apple Pencil announces itself as a pen and writes without any of
   * this. Every other stylus -- and a finger -- is a touch, which the deck
   * reads as navigation, and on a tablet there was then no way to say "I
   * want to write": the key that says it does not exist there. The button is
   * shown while projecting on anything with a touch screen, and it is the
   * same switch `a` throws.
   */
  let penBtn = null;
  /** The two-button menu a selection or a held press puts on the slide. */
  let pickMenu = null;

  const closePickMenu = () => {
    pickMenu?.remove();
    pickMenu = null;
  };

  /**
   * A menu where the hand is looking, and nowhere else.
   *
   * It appears when a rectangle has caught something -- copy, delete -- and
   * where a press is held on empty slide with something taken -- paste. It
   * goes away by itself at the first sign that it was not wanted: the
   * selection dropped, a stroke begun, the deck moved on, the tool changed.
   * Nothing in it is reachable by the pen while it writes, since it is part
   * of this view's own furniture.
   */
  const openPickMenu = (where, items) => {
    closePickMenu();
    if (!items.length) return;
    pickMenu = document.createElement("div");
    pickMenu.className = "slide-pick-menu";
    for (const [label, run] of items) {
      const button = document.createElement("button");
      button.type = "button";
      button.textContent = label;
      button.addEventListener("click", (ev) => {
        ev.stopPropagation();
        run();
      });
      pickMenu.appendChild(button);
    }
    preview.appendChild(pickMenu);
    // Above the thing it acts on, and inside the pane whatever the slide's
    // own position: a selection made against the top edge would otherwise
    // put its menu off the screen.
    const pane = preview.getBoundingClientRect();
    const size = pickMenu.getBoundingClientRect();
    const above = where.top - size.height - 10;
    const left = Math.min(Math.max(where.left - pane.left, 8), Math.max(8, pane.width - size.width - 8));
    const top = above > pane.top + 8 ? above - pane.top : Math.min(where.bottom - pane.top + 10, pane.height - size.height - 8);
    pickMenu.style.left = `${Math.round(left)}px`;
    pickMenu.style.top = `${Math.round(top)}px`;
  };

  /**
   * The button wears the tool.
   *
   * Four of them answer the same pointer now -- writing, the eraser, the
   * laser, the rectangle -- and the one thing a hand needs to know at any
   * moment is which. The palette says it too, but the palette is folded away
   * most of the time, and the button never is.
   */
  const TOOL_FACE = {
    laser: ["\u2609", "The laser is pointing \u2014 tap for the palette"],
    select: ["\u2B1A", "Picking strokes out with a rectangle \u2014 tap for the palette"],
    erase: ["\u232B", "The eraser is in hand \u2014 tap for the palette"],
    write: ["\u270E", "Write on the slide \u2014 tap for the palette"],
  };
  const showTool = () => {
    if (!penBtn) return;
    const tool = laser.isOn() ? "laser" : ink.isSelecting() ? "select" : ink.isErasing() ? "erase" : "write";
    const [face, says] = TOOL_FACE[tool];
    penBtn.textContent = face;
    penBtn.title = says;
    penBtn.dataset.tool = tool;
  };

  /**
   * Which of the four is in hand, and the only way to change it.
   *
   * Writing, erasing, choosing and pointing used to be three switches on the
   * ink and one on the laser, each able to be on while another was: the
   * palette could show a ring on the pencil, the eraser and the laser at
   * once, with only the last one pressed doing anything. Four tools that
   * answer the same hand are one state, so they are one state here.
   */
  const TOOLS = ["write", "erase", "select", "laser"];
  const currentTool = () => (laser.isOn() ? "laser" : ink.tool());
  const useTool = (wanted) => {
    const name = TOOLS.includes(wanted) ? wanted : "none";
    ink.setTool(name === "laser" ? "none" : name);
    if (name === "laser") {
      if (!laser.isOn()) laser.toggle();
    } else laser.off();
    closePickMenu();
    if (name === "write") preview.dataset.slideInk = "1";
    else delete preview.dataset.slideInk;
    if (penBtn) penBtn.toggleAttribute("data-on", name !== "none");
    if (palette) buildPalette();
    showTool();
    return name;
  };
  /** The same tool pressed twice puts it down. */
  const pickTool = (wanted) => useTool(currentTool() === wanted ? "none" : wanted);
  const toggleInk = () => pickTool("write");

  /**
   * The palette: colour, weight, undo and wipe, within a thumb's reach.
   *
   * Unfolded by the pen button, which does nothing else: writing is a switch
   * in here, among the tools it is now one of. The two keys that do the same work, `z` and
   * `e`, ask for a keyboard a tablet has not got -- so on the very device
   * where one writes by hand, taking back a stroke was impossible until now.
   * That, rather than the colours, is what this is for.
   */
  let palette = null;

  const closePalette = () => {
    palette?.remove();
    palette = null;
    penBtn?.removeAttribute("data-open");
  };

  const buildPalette = () => {
    if (!palette) return;
    palette.textContent = "";
    const style = ink.style();

    const colours = document.createElement("div");
    colours.className = "slide-pen-row";
    for (const colour of style.palette) {
      const dot = document.createElement("button");
      dot.type = "button";
      dot.className = "slide-pen-swatch";
      dot.style.background = colour;
      dot.title = colour;
      if (String(colour).toLowerCase() === String(style.color).toLowerCase()) dot.setAttribute("data-on", "");
      dot.addEventListener("click", (ev) => {
        ev.stopPropagation();
        ink.setStyle({ color: colour });
        // With something caught under the rectangle, the colour is for it:
        // the hand is looking at what it chose, and taking that as "I want
        // to write now" threw the selection away just as it became useful.
        if (ink.restyleSelection({ color: colour })) return void buildPalette();
        // Otherwise reaching for a colour is asking to write, not to go on
        // erasing or choosing -- unless the laser is what is pointing, which
        // simply changes colour.
        if (!laser.isOn()) useTool("write");
        else buildPalette();
      });
      colours.appendChild(dot);
    }

    const widths = document.createElement("div");
    widths.className = "slide-pen-row";
    for (const width of style.widths) {
      const pick = document.createElement("button");
      pick.type = "button";
      pick.className = "slide-pen-width";
      pick.title = `${width}px`;
      if (Number(width) === Number(style.width)) pick.setAttribute("data-on", "");
      const bar = document.createElement("span");
      // Shown at the weight it writes at, which says more than a number.
      bar.style.height = `${Math.max(2, Math.round(width))}px`;
      bar.style.background = style.color;
      pick.appendChild(bar);
      pick.addEventListener("click", (ev) => {
        ev.stopPropagation();
        ink.setStyle({ width });
        ink.restyleSelection({ width });
        buildPalette();
      });
      widths.appendChild(pick);
    }

    const actions = document.createElement("div");
    actions.className = "slide-pen-row";
    const act = (label, title, run) => {
      const button = document.createElement("button");
      button.type = "button";
      button.className = "slide-pen-act";
      button.textContent = label;
      button.title = title;
      button.addEventListener("click", (ev) => {
        ev.stopPropagation();
        run();
      });
      actions.appendChild(button);
    };
    // An eraser one can reach. A Surface pen has an end for this and says so;
    // an Apple Pencil has none, and its double tap never reaches a web page.
    // Pointing rather than writing, with the same colour in hand. The ink is
    // blocked while the laser is on, so the two can never answer at once.
    const beam = document.createElement("button");
    beam.type = "button";
    beam.className = "slide-pen-act";
    beam.textContent = "\u2609";
    beam.title = "Point with the laser instead of writing";
    if (currentTool() === "laser") beam.setAttribute("data-on", "");
    beam.addEventListener("click", (ev) => {
      ev.stopPropagation();
      pickTool("laser");
    });
    actions.appendChild(beam);

    // Writing, as a switch among its peers. On a tablet the pen writes
    // whatever this says; it is the finger and the mouse that need letting
    // in, which is what this turns on -- and what the ring reports.
    const nib = document.createElement("button");
    nib.type = "button";
    nib.className = "slide-pen-act";
    nib.textContent = TOOL_FACE.write[0];
    nib.title = "Write with a finger or the mouse too";
    if (currentTool() === "write") nib.setAttribute("data-on", "");
    nib.addEventListener("click", (ev) => {
      ev.stopPropagation();
      pickTool("write");
    });
    actions.insertBefore(nib, actions.firstChild);

    const rubber = document.createElement("button");
    rubber.type = "button";
    rubber.className = "slide-pen-act";
    // Not an outlined square: beside the rectangle that picks strokes out,
    // two outlined squares are one shape asked to mean two things.
    rubber.textContent = "\u232B";
    rubber.title = "Erase strokes the pen passes over";
    if (currentTool() === "erase") rubber.setAttribute("data-on", "");
    rubber.addEventListener("click", (ev) => {
      ev.stopPropagation();
      pickTool("erase");
    });
    actions.appendChild(rubber);

    // Choosing rather than writing: a rectangle takes what it encloses, and
    // a drag inside it carries the lot. Enclosed and not merely touched, so
    // that half of a neighbouring word is never carried off.
    const lasso = document.createElement("button");
    lasso.type = "button";
    lasso.className = "slide-pen-act";
    lasso.textContent = "\u2B1A";
    lasso.title = "Pick strokes out with a rectangle, and move them";
    if (currentTool() === "select") lasso.setAttribute("data-on", "");
    lasso.addEventListener("click", (ev) => {
      ev.stopPropagation();
      pickTool("select");
    });
    actions.appendChild(lasso);
    if (addSlide) act("\u002B", "Add a blank slide after this one", addBlankSlide);
    act("\u21B6", "Take back the last stroke on this slide", () => ink.undo(slides()[slide] ?? null));
    act("\u2715", "Wipe this slide's ink", () => ink.clearSlide(slides()[slide] ?? null));

    palette.append(colours, widths, actions);
  };

  /**
   * A blank slide, after the one being shown.
   *
   * The document is written into, so the deck re-renders and every element
   * is replaced -- which the ink survives only on slides that have names. So
   * the annotated ones are named first, if any still lack one, and the
   * writing of the new slide waits for that to have landed. The new slide is
   * born named, and the deck moves to it as soon as it appears.
   */
  const addBlankSlide = () => {
    if (!addSlide) return;
    const write = () => {
      const made = addSlide({
        nextEl: slides()[slide + 1] ?? null,
        ruled: getSettings()?.ruled,
        // The marker this deck is cut by. A deck that says `marker: dash` is
        // not cut at `+++` at all, so a slide inserted with one would have
        // been folded into the slide above it, carrying its identifier and
        // its guide in with it.
        marker: getSettings()?.marker === "dash" ? "---" : "+++",
      });
      if (made?.id) goToId = made.id;
    };
    const unnamed = slides().filter((el) => ink.hasInk(el) && !el.dataset.slideId);
    if (unnamed.length && identify) {
      afterNames = write;
      nameAnnotatedSlides();
      // Nothing was written after all -- do not leave the errand hanging.
      if (!pendingInk) {
        afterNames = null;
        write();
      }
      return;
    }
    write();
  };

  /** The slide just created, once the render has produced it. */
  const followNewSlide = () => {
    if (!goToId) return;
    const index = slides().findIndex((el) => el.dataset.slideId === goToId);
    if (index < 0) return;
    goToId = null;
    preview.dataset.slideDir = index >= slide ? "next" : "prev";
    slide = index;
    fragment = 0;
    schedule();
  };

  const openPalette = () => {
    if (palette || !penBtn) return;
    palette = document.createElement("div");
    palette.className = "slide-pen-palette";
    penBtn.setAttribute("data-open", "");
    preview.appendChild(palette);
    buildPalette();
  };

  const startPenButton = () => {
    // On every machine, not only on the ones with a touch screen. It was the
    // keyboard's absence that called it into being, and that made it easy to
    // forget that on a desktop it is the only visible way in: `a` writes, but
    // only for someone who has been told, and the palette hangs off this
    // button alone. `slides.ink.button: false` puts it away.
    if (penBtn || ink.style().button === false) return;
    penBtn = document.createElement("button");
    penBtn.type = "button";
    penBtn.className = "slide-pen-btn";
    penBtn.title = TOOL_FACE.write[1];
    penBtn.textContent = TOOL_FACE.write[0];
    penBtn.dataset.tool = "write";
    // Its own click, and nobody else's: the pane underneath would read it as
    // a tap in the back zone and go to the previous slide.
    //
    // The button opens the palette and closes it again, and nothing else.
    // It used to turn writing on, with a long press for the palette, which
    // put the gesture one has to be told about on the thing one reaches for
    // most: four tools live in that palette now, and the hand that wants one
    // of them should not have to hold still for half a second to be let in.
    // Writing is a switch inside, among its peers.
    penBtn.addEventListener("pointerdown", (ev) => ev.stopPropagation());
    penBtn.addEventListener("click", (ev) => {
      ev.stopPropagation();
      if (palette) closePalette();
      else openPalette();
    });
    // The menu a right click would open over the projection is not wanted
    // here; it unfolds the palette instead, as it always did.
    penBtn.addEventListener("contextmenu", (ev) => {
      ev.preventDefault();
      ev.stopPropagation();
      if (!palette) openPalette();
    });
    preview.appendChild(penBtn);
  };

  const stopPenButton = () => {
    closePalette();
    penBtn?.remove();
    penBtn = null;
  };

  let probe = null;
  let probeLine = null;
  let probeLog = null;
  let probeTimer = 0;
  let probeFrames = 0;
  const probeOn = () => Boolean(getSettings()?.inkDebug);

  const probeTick = () => {
    if (!probe) return;
    const s = ink.stats();
    probeLine.textContent =
      `${s.kinds || "—"} · down ${s.down} → ${s.started} traits` +
      (s.refused || s.noSlide || s.onWidget ? ` · refusés ${s.refused} (paumes ${s.palms})/hors-diapo ${s.noSlide}/sur-élément ${s.onWidget}` : "") +
      ` · up ${s.up} cancel ${s.cancel} perdus ${s.lost} orphelins ${s.orphans} mv-orphelins ${s.strayMoves} rattrapés ${s.rescued}` +
      ` | measure ${deckStats.measures} (${Math.round(deckStats.measureMs)} ms) mut ${deckStats.mutations} resize ${deckStats.resizes} img ${Math.round(deckStats.worstFrame)} ms`;
    // Only while nobody is reading it: replacing the text under a finger that
    // is selecting it is the one way to make a log impossible to copy.
    if (!probe.contains(preview.getRootNode().getSelection?.()?.anchorNode ?? null)) probeLog.textContent = s.log || "(rien encore)";
  };

  const probeLoop = (previous) => {
    if (!probe) return;
    const now = performance.now();
    if (previous) deckStats.worstFrame = Math.max(deckStats.worstFrame, now - previous);
    probeFrames = requestAnimationFrame(() => probeLoop(now));
  };

  const startProbe = () => {
    if (probe || !probeOn()) return;
    probe = document.createElement("div");
    probe.className = "ink-probe";
    probeLine = document.createElement("div");
    probeLog = document.createElement("pre");
    probeLog.className = "ink-probe-log";
    const bar = document.createElement("div");
    bar.className = "ink-probe-bar";

    // Copied rather than read out loud: a stream of pointer events is forty
    // lines, and typing them back by hand is how a detail gets lost.
    const copy = document.createElement("button");
    copy.type = "button";
    copy.textContent = "copier";
    copy.addEventListener("click", async (ev) => {
      ev.stopPropagation();
      const text = `${probeLine.textContent}\n${probeLog.textContent}`;
      try {
        await navigator.clipboard.writeText(text);
        copy.textContent = "copié";
      } catch {
        // No clipboard on an insecure origin, and no second chance either:
        // the text is selected instead, for the system's own menu.
        const range = document.createRange();
        range.selectNodeContents(probeLog);
        const selection = preview.getRootNode().getSelection?.() ?? window.getSelection();
        selection?.removeAllRanges();
        selection?.addRange(range);
        copy.textContent = "sélectionné";
      }
      setTimeout(() => (copy.textContent = "copier"), 1500);
    });

    const clear = document.createElement("button");
    clear.type = "button";
    clear.textContent = "vider";
    clear.addEventListener("click", (ev) => {
      ev.stopPropagation();
      ink.clearLog();
      probeLog.textContent = "(rien encore)";
    });

    bar.append(copy, clear);
    probe.append(probeLine, probeLog, bar);
    preview.appendChild(probe);
    probeTimer = setInterval(probeTick, 250);
    probeLoop(0);
  };

  const stopProbe = () => {
    clearInterval(probeTimer);
    cancelAnimationFrame(probeFrames);
    probe?.remove();
    probe = null;
    probeLine = null;
    probeLog = null;
    deckStats.worstFrame = 0;
  };

  /**
   * The slides that were written on, given names, as the talk ends.
   *
   * Writing into the document re-renders the slides it changed, and the ink
   * lives inside those elements -- so it is lifted off first, by rank, and
   * laid back on afterwards, when the names have arrived. Rank is the right
   * key for exactly this moment: nothing is being added or removed, only a
   * comment line inside slides that already exist.
   *
   * Done at the end of a projection and never during one: a re-render in the
   * middle of a talk would take the ink off the screen under the speaker.
   */
  let pendingInk = null;
  let pendingTimer = 0;
  /** What to do once the names are written and the ink is back on the slides. */
  let afterNames = null;
  /** The slide to go to when it appears: a slide that does not exist yet. */
  let goToId = null;

  /**
   * What was drawn, handed to whoever keeps it.
   *
   * Said by slide identifier, which is the only key that survives the deck
   * being edited -- so it is said after the names have been written, and
   * again when the slide view is left.
   */
  function publishInk() {
    if (!onInk) return;
    const { w, h } = slideSize(getSettings());
    onInk({ slides: currentInk ?? ink.snapshot("id"), size: { w, h } });
  }

  /**
   * The ink of an earlier day, laid on the slides that answer to its names.
   *
   * Tried again after each render rather than once when the view opens: the
   * companion file is read while the document is opened, which may be before
   * this view exists or a moment after, and a slide only answers to its name
   * once it carries one.
   */
  function layStoredInk() {
    if (inkLaid || !savedInk) return;
    // The answer may be a promise: looking for the file can mean waiting for
    // a folder the reader has only just granted.
    const answer = savedInk();
    if (answer && typeof answer.then === "function") {
      answer.then((data) => lay(data)).catch(() => {});
      return;
    }
    lay(answer);
  }

  function lay(data) {
    if (inkLaid || !data?.slides || !Object.keys(data.slides).length) return;
    const laid = ink.restore(data.slides, "id");
    if (!laid) return;
    currentInk = data.slides;
    inkLaid = true;
    console.log(`[slides] ${laid} stroke(s) restored from the document's companion file.`);
  }

  /** A render that wiped the ink: what was drawn is put back on. */
  function keepInkThroughRender() {
    if (!currentInk) {
      layStoredInk();
      return;
    }
    const expected = Object.values(currentInk).reduce((n, strokes) => n + (strokes?.length ?? 0), 0);
    if (expected && ink.count() < expected) ink.restore(currentInk, "id");
  }

  const layInkBack = () => {
    if (!pendingInk) return;
    const data = pendingInk;
    pendingInk = null;
    clearTimeout(pendingTimer);
    ink.restore(data, "index");
    currentInk = ink.snapshot("id");
    inkLaid = true;
    publishInk();
    // The ink is filed under the slides' names, and the names have only just
    // been written: this is the first moment the file can be right. Leaving
    // a talk wrote it a beat ago, when a slide drawn on for the first time
    // still had no name and was therefore left out.
    keepInk?.();
    const errand = afterNames;
    afterNames = null;
    errand?.();
  };

  const nameAnnotatedSlides = () => {
    if (!identify) return;
    const written = slides().filter((el) => ink.hasInk(el));
    if (!written.length) return;
    const unnamed = written.filter((el) => !el.dataset.slideId);
    if (!unnamed.length) {
      publishInk();
      return;
    }
    pendingInk = ink.snapshot("index");
    let done = null;
    try {
      done = identify(unnamed);
    } catch (err) {
      console.warn("[slides] the slides could not be named:", err);
      pendingInk = null;
      return;
    }
    if (done?.lost?.length)
      console.warn(`[slides] ${done.lost.length} annotated slide(s) could not be placed in the document, so their ink is not named.`);
    // The render is the document's own business and does not announce itself;
    // the observer below hears it, and this is the floor under that.
    pendingTimer = setTimeout(layInkBack, 600);
  };

  // Leaving fullscreen by the browser's own means -- Escape, the system
  // gesture, another window -- has to end the presentation too, or the pane
  // would stay in projection mode inside the editor.
  const onFullscreen = () => {
    if (presenting && !previewIsFullscreen()) stopPresenting();
  };

  /**
   * What the last press came from, for the click that follows it.
   *
   * A `click` event is a PointerEvent in a modern engine and carries
   * `pointerType`, but not everywhere and not always for a synthesised
   * click, so the press is remembered rather than the click interrogated.
   * Capture, so that a press swallowed by a cell is still seen.
   */
  let lastPointerType = "mouse";
  const onPointerDown = (ev) => {
    lastPointerType = ev.pointerType || "mouse";
  };

  /** When the corner was last tapped, for the second tap that ends the talk. */
  let quitArmedAt = 0;

  const zonesOf = () => getSettings()?.tapZones ?? "touch";

  /** Whether this pointer gets the zones at all. */
  const zonesApply = () => {
    const zones = zonesOf();
    if (zones === "none") return false;
    if (zones === "all") return true;
    return lastPointerType === "touch" || lastPointerType === "pen";
  };

  /** Whether a click landed on the slide itself rather than beside it. */
  const onSlideSurface = (ev) => {
    const box = (slides()[slide] ?? null)?.getBoundingClientRect();
    if (!box || !(box.width > 0)) return true;
    return ev.clientX >= box.left && ev.clientX <= box.right && ev.clientY >= box.top && ev.clientY <= box.bottom;
  };

  const onClick = (ev) => {
    if (!presenting) return;
    // The margin navigates, the slide belongs to the tool in hand.
    //
    // While the laser is up, a click on the slide draws with it and must not
    // also move the deck on. Around the slide there is nothing to point at:
    // that band -- whatever the window leaves over once the slide is scaled
    // into it -- turns the page, which is what the ink has done all along by
    // simply refusing a contact that lands on no slide. Without this, moving
    // from one slide to the next meant putting the laser away and taking it
    // out again. Before the panorama, which the laser is never up in.
    if (laser.isOn() && !inNavStrip(ev) && onSlideSurface(ev)) return;
    // A pen that has just written also produces a click, which would turn the
    // page under the line it drew -- and so does a palm resting on the glass
    // and lifting again while the pen is still writing. A click carries no
    // pointer type, so the stroke in progress, or the one that just ended,
    // answers for it.
    if (ink.isDrawing() || ink.justDrew()) return;
    // In the panorama every click is a choice, including one that lands on a
    // cell's button or a link: a thumbnail is a picture of a slide, not a
    // slide one can work in.
    if (panorama) {
      const chunk = ev.target instanceof Element ? ev.target.closest("html-chunk") : null;
      const idx = chunk ? slides().indexOf(chunk) : -1;
      if (idx >= 0) {
        ev.preventDefault();
        leavePanorama(idx);
        return;
      }
      // The band that opened it closes it, and on the same terms as Escape:
      // back where one came from. Without this the panorama is a room with
      // no door for a hand -- `o` is not on a tablet.
      const band = () => tapZoneAt(ev.clientX, ev.clientY, preview.getBoundingClientRect(), { full: true }) === "overview";
      if (zonesApply() && getSettings()?.tapFull === true && band()) {
        ev.preventDefault();
        leavePanorama(null);
      }
      return;
    }
    // A click advances, as in every other presenter -- but not one that was
    // aimed at something: a cell's button, its editor, a link, a figure to
    // open full screen, the summary of a dropdown, or anything inside one that
    // is open, where the audience is being shown something rather than asked
    // to move on.
    const t = ev.target;
    if (t instanceof Element && t.closest("a, button, input, summary, details[open], .cm-editor, .code-cell-host, .pyodide-wrapper, img")) return;
    // Nor a click that ends a selection: underlining a formula while speaking
    // is a gesture, not a request for the next slide. Asked of the element's
    // own root, since a cell's output lives in a shadow tree.
    const selection = t instanceof Element ? (t.getRootNode().getSelection?.() ?? window.getSelection?.()) : window.getSelection?.();
    if (selection && !selection.isCollapsed) return;

    // Left to go back, the rest to go on -- for a finger, which has no keys,
    // and for a mouse only if the deck asks (`slides.tapZones`). A tablet is
    // the reason this exists: a tap advanced and nothing went back, so a
    // slide passed too soon could not be recovered without a keyboard.
    if (!zonesApply()) return void go(1);

    ev.preventDefault();
    const zone = tapZoneAt(ev.clientX, ev.clientY, preview.getBoundingClientRect(), { full: getSettings()?.tapFull === true });

    if (zone === "quit") {
      // Two taps, and the first one deliberately does nothing at all: a
      // single tap in that corner must neither end the talk nor turn the
      // page, or the corner would be worse than no corner.
      const now = Date.now();
      if (now - quitArmedAt < DOUBLE_TAP_MS) {
        quitArmedAt = 0;
        stopPresenting();
      } else {
        quitArmedAt = now;
      }
      return;
    }
    quitArmedAt = 0;
    if (zone === "overview") return void enterPanorama();
    go(zone === "prev" ? -1 : 1);
  };

  const present = document.createElement("button");
  present.type = "button";
  present.className = "slide-present-btn";
  present.title = "Present from the slide in view (Escape to leave)";
  present.textContent = "▶";
  present.addEventListener("click", () => startPresenting());
  /**
   * The same button, pressed from elsewhere.
   *
   * An address can ask for a projection -- a link that hands a course out
   * and opens it already on the screen -- and what asks is the editor, which
   * has the pane but not this view's insides. An event on the pane is the
   * whole of the interface: nothing of the view leaks, and a deck that is
   * already being shown is left alone rather than restarted.
   */
  const onAskedToPresent = () => {
    if (!presenting) startPresenting();
  };
  preview.addEventListener("myst-present", onAskedToPresent);
  // First, not last: the pane scrolls, and a control appended after every
  // slide sits at the far end of that scroll rather than in the corner.
  preview.insertBefore(present, preview.firstChild);

  /** The mouse moves the cursor too, so pointing and typing never disagree. */
  const onHover = (ev) => {
    if (!panorama) return;
    const chunk = ev.target instanceof Element ? ev.target.closest("html-chunk") : null;
    const idx = chunk ? slides().indexOf(chunk) : -1;
    if (idx >= 0 && idx !== cursor) {
      cursor = idx;
      markCursor();
    }
  };

  document.addEventListener("keydown", onKey);
  document.addEventListener("fullscreenchange", onFullscreen);
  /**
   * A click on a figure, taken before anything else sees it.
   *
   * In the capture phase for one reason: a cell's output area listens for
   * clicks on its own images, and a bubbling listener here would run after
   * it. On a document's figure we take the click; on a cell's we let it
   * through, so that its own viewer -- wheel to zoom, drag to pan -- opens
   * as it always has.
   *
   * It costs nothing when the deck is not being shown, and nothing on a
   * click that lands anywhere else: `zoomableFrom` answers null, and the
   * ordinary click handler below gets the event as before.
   */
  const onFigureClick = (ev) => {
    if (!presenting || figureZoom.isOpen()) return;
    const node = zoomableFrom(ev.target);
    if (!node || node.closest(".code-cell-host, .pyodide-wrapper")) return;
    ev.preventDefault();
    ev.stopPropagation();
    figureZoom.open(node);
  };

  preview.addEventListener("pointerdown", onPointerDown, true);
  preview.addEventListener("click", onFigureClick, true);
  preview.addEventListener("click", onClick);
  preview.addEventListener("mouseover", onHover);

  // Ctrl/Cmd and the wheel: the gesture every viewer already knows, and one
  // that needs no focus -- the cursor is in the source, which is where it
  // should stay. preventDefault, or the browser zooms its own page instead.
  const onWheel = (ev) => {
    if (!ev.ctrlKey && !ev.metaKey) return;
    ev.preventDefault();
    const next = zoom * Math.exp(-ev.deltaY * 0.002);
    // A detent at 100%, so the way back to "exactly what fits" is findable
    // without a reset command.
    const snapped = Math.abs(next - 1) < ZOOM_SNAP ? 1 : next;
    zoom = Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, snapped));
    writeZoom(zoom);
    flashBadge();
    schedule();
  };
  preview.addEventListener("wheel", onWheel, { passive: false });

  /**
   * Ink from another day, put back on the slides that carry its names.
   *
   * Once, when the view opens: a slide answers to its identifier, so there is
   * nothing to match up and nothing to guess. A deck whose nominal size has
   * changed since is still drawn correctly, the strokes being in the
   * coordinates of that box rather than of any screen -- only their
   * proportions would be off, which is a question for the day somebody
   * actually resizes a deck mid-year.
   */
  layStoredInk();

  const resizeObserver = new ResizeObserver(() => {
    deckStats.resizes += 1;
    schedule();
  });
  resizeObserver.observe(preview);
  // A toolbar sliding away changes what is visible without changing the pane,
  // so the observer above never hears about it.
  const viewport = window.visualViewport;
  viewport?.addEventListener("resize", schedule);
  viewport?.addEventListener("scroll", schedule);

  // The pane is emptied and rebuilt on a full re-render, taking the button
  // with it; it is put back rather than assumed to be there.
  const keepControls = () => {
    if (present.parentNode !== preview || preview.firstChild !== present) {
      preview.insertBefore(present, preview.firstChild);
    }
    // And everything else this view hangs on the pane. A full render empties
    // the pane of its children, which is why the button above is put back on
    // every mutation -- the write button, its palette and the debug panel
    // live there too, and writing a slide into the document took them away
    // at the very moment one had just used them.
    for (const control of [penBtn, palette, probe]) {
      if (control && control.parentNode !== preview) preview.appendChild(control);
    }
  };

  const mutationObserver = new MutationObserver((records) => {
    // A pen writing is not a document changing: see inkOnlyMutations.
    if (inkOnlyMutations(records)) return;
    deckStats.mutations += 1;
    // A render has just happened -- which is what we were waiting for.
    if (pendingInk) layInkBack();
    else keepInkThroughRender();
    followNewSlide();
    keepControls();
    settled();
  });
  mutationObserver.observe(preview, { childList: true, subtree: true });

  preview.addEventListener("load", settled, true);
  schedule();

  return () => {
    // Leaving the slide view: the cells may write what they held back while
    // they were on slides. Symmetrical with the end of a projection, and the
    // moment that matters in preparation, where no projection ever starts.
    flushDeferredCellSources(preview);
    cancelAnimationFrame(frame);
    clearTimeout(settle);
    clearTimeout(badgeTimer);
    preview.removeEventListener("wheel", onWheel);
    preview.removeEventListener("pointerdown", onPointerDown, true);
    preview.removeEventListener("click", onFigureClick, true);
    preview.removeEventListener("click", onClick);
    figureZoom.destroy();
    document.removeEventListener("keydown", onKey);
    preview.removeEventListener("mouseover", onHover);
    preview.removeEventListener("myst-present", onAskedToPresent);
    preview.classList.remove("panorama");
    preview.style.removeProperty("--pano-cols");
    preview.style.removeProperty("--pano-scale");
    preview.style.removeProperty("--pano-gap");
    document.removeEventListener("fullscreenchange", onFullscreen);
    clearInterval(clockTimer);
    clockTimer = 0;
    publishInk();
    laser.destroy();
    ink.destroy();
    stopPenButton();
    stopProbe();
    if (previewIsFullscreen()) document.exitFullscreen?.().catch(() => {});
    preview.classList.remove("presenting");
    badge.remove();
    present.remove();
    resizeObserver.disconnect();
    viewport?.removeEventListener("resize", schedule);
    viewport?.removeEventListener("scroll", schedule);
    mutationObserver.disconnect();
    preview.removeEventListener("load", settled, true);
    for (const el of slides()) {
      delete el.dataset.slideIndex;
      delete el.dataset.slideTotal;
      delete el.dataset.slideOverflow;
      delete el.dataset.slideCurrent;
      delete el.dataset.panoCursor;
      delete el.dataset.fragment;
      delete el.dataset.footerPage;
      el.querySelector(":scope > .slide-header")?.remove();
      el.querySelector(":scope > .slide-footer")?.remove();
    }
    preview.style.removeProperty("--slide-w");
    preview.style.removeProperty("--slide-h");
    preview.style.removeProperty("--slide-font");
    preview.style.removeProperty("--slide-code-font");
    preview.style.removeProperty("--slide-align");
    preview.style.removeProperty("--slide-header-push");
    preview.style.removeProperty("--slide-bg");
    preview.style.removeProperty("--slide-padding");
    preview.style.removeProperty("--slide-pad-top");
    preview.style.removeProperty("--slide-top");
    preview.style.removeProperty("--caption-font");
    preview.style.removeProperty("--slide-anim-time");
    preview.style.removeProperty("--slide-progress");
    preview.style.removeProperty("--slide-progress-color");
    delete preview.dataset.slideProgress;
    delete preview.dataset.slideTransition;
    delete preview.dataset.slideDir;
    preview.classList.remove("measuring-slides");
    preview.style.removeProperty("--slide-scale");
  };
}
