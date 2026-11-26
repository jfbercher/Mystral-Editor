import { ViewPlugin } from "@codemirror/view";
import { OWNERSHIP_MS, editorScroller, editorOffsetOf, previewOffsetOf } from "./syncScrollContinuous.js";
import { getLineById } from "../markdown/markdownSourceMap.js";

/**
 * Source and slides, kept in step while a deck is being prepared.
 *
 * The slide view keeps both panes -- that is what makes it an editing mode
 * rather than a projector -- and they scrolled independently, so finding in
 * the source the slide one was looking at meant counting them.
 *
 * Two things separate this from the continuous sync of the dual pane, and
 * only two. The anchors are the slides rather than every rendered line:
 * thirty of them instead of hundreds, read from the chunks the slide view
 * cuts the preview into, each taking the line its source begins on. And the
 * alignment snaps instead of interpolating, there being nothing meaningful
 * between two slides -- a point halfway down a slide corresponds to no
 * particular line of its source.
 *
 * What it does is one rule read from both ends. Scrolling the slides puts the
 * source on the first slide boundary at or below the top of the pane -- the
 * first slide one sees whole -- and falls back to the slide one is inside
 * when none is. Scrolling the source puts the slides on the one holding the
 * first visible line. Granularity is the slide, so a slow scroll of the
 * preview moves the source in steps; that is the mode, not a defect.
 *
 * Who follows whom is settled exactly as it is in the dual pane: a gesture on
 * a pane claims the sync for a fifth of a second, the other pane follows
 * without answering back, and the claim lapses on its own. Without it the two
 * would push each other down the document, each reading the other's correction
 * as a scroll of its own.
 *
 * Always on in this mode, deliberately: in slide preparation, seeing the
 * source of the slide in front of you is the point of having both panes.
 */

/** The slides of the deck, in order, as the slide view lays them out. */
function slidesOf(preview) {
  return [...preview.querySelectorAll(":scope > html-chunk:not([data-slide-hidden])")];
}

/**
 * The first source line a slide renders anything from.
 *
 * The first element inside it that carries a line id, which the source map
 * put there -- a slide's own box has no line of its own.
 */
function lineOfSlide(slide, lineMap) {
  for (const el of slide.querySelectorAll("[data-line-id]")) {
    const line = getLineById(lineMap, el.dataset.lineId);
    if (line) return line;
  }
  return null;
}

/** A slide cut: three dashes or three pluses, and their fragment forms. */
const CUT = /^(?:-{3,}|\+{3,})[ \t]*$/;

/** A line between the cut and the first rendered one: blank, or a `%` comment. */
const BETWEEN = /^(?:[ \t]*|[ \t]*%.*)$/;

/**
 * Where a slide begins in the source, rather than where it first shows.
 *
 * A slide's head renders nothing: the cut itself, and the `%` lines that
 * configure the slide -- `% verticalAlign: center`, `% slide-vspace:`, a
 * bookmark. Anchoring on the first element that carries a line id therefore
 * put the source on the first line one can *see* on the slide, leaving its
 * settings above the top of the pane -- which are precisely what one scrolls
 * to a slide to edit.
 *
 * So the walk goes up from that first line over what renders nothing, and
 * stops on the cut, which becomes the anchor. It stops at the first line that
 * is neither, so it cannot wander into the slide above, and `floor` -- the
 * previous slide's own first line -- bounds it in any case: a slide cut at a
 * heading has no marker above it, and nothing should be stepped over to look
 * for one that is not there.
 */
export function slideStart(doc, line, floor = 0) {
  // A line the document no longer has. Line ids come from the last render,
  // and an undo can shorten the document well before the preview is rebuilt:
  // a deck of thirty slides collapsing to one leaves anchors pointing a
  // hundred lines past the end. `editorOffsetOf` says so by returning null
  // and the anchor is dropped -- but it is reached only after this walk, so
  // the walk must not read the document on trust. Returning the line
  // unchanged hands it straight to that check.
  if (line < 1 || line > doc.lines) return line;

  for (let n = line - 1; n > floor && n >= 1; n--) {
    const text = doc.line(n).text;
    if (CUT.test(text)) return n;
    if (!BETWEEN.test(text)) break;
  }
  return line;
}

/**
 * Which slide the other pane should be put on.
 *
 * Pulled out of the plugin so it can be tried on its own: the rule is the
 * whole of the feature, and it is two lines of comparison that are easy to
 * get subtly wrong at the ends of the deck.
 *
 * `slack` absorbs the pixel a slide sitting exactly at the top of a pane is
 * as likely to be above as below; without it the choice flickers between two
 * slides and the other pane jitters.
 */
export function chooseAnchor(anchors, who, top, slack = 2) {
  if (!anchors?.length) return null;
  if (who === "preview") {
    // The first slide that begins at or below the top of the pane -- the
    // first one seen whole -- and, failing that, the slide one is in the
    // middle of.
    const next = anchors.find((a) => a.preview >= top - slack);
    if (next) return next;
    return [...anchors].reverse().find((a) => a.preview <= top + slack) ?? null;
  }
  // The slide holding the first visible line: the last one that begins at or
  // above it, and the first slide while one is above them all.
  return [...anchors].reverse().find((a) => a.editor <= top + slack) ?? anchors[0];
}

export const syncScrollSlides = (text) =>
  ViewPlugin.fromClass(
    class {
      constructor(view) {
        this.view = view;
        this.owner = null;
        this.ownedUntil = 0;
        this.frame = 0;
        this.exitFrame = 0;
        // Set while a presentation is being left: the panes must stop
        // answering each other until the source has been put on the slide
        // that was showing. See `toSlide`.
        this.pinned = false;
        this.anchorCache = null;
        this.anchorsAt = 0;

        this.claim = (who) => {
          this.owner = who;
          this.ownedUntil = performance.now() + OWNERSHIP_MS;
        };
        this.mine = (who) => this.owner === who || performance.now() > this.ownedUntil;

        this.onEditorScroll = () => this.schedule("editor");
        this.onPreviewScroll = () => this.schedule("preview");
        this.onEditorGesture = () => this.claim("editor");
        this.onPreviewGesture = () => this.claim("preview");
        this.onSlidesExit = (ev) => this.toSlide(ev?.detail?.index);

        this.scroller = null;
        this.preview = null;
        this.attachEditor();
        this.attachPreview();

        // Askable from the console, like the sync of the dual pane:
        //   window.mystralSlideSync()
        globalThis.mystralSlideSync = () => ({
          editor: Boolean(this.scroller),
          preview: Boolean(this.preview),
          slides: this.anchors()?.length ?? 0,
          last: this.last ?? null,
        });
      }

      /**
       * Put the source on one slide, whatever either pane was showing.
       *
       * Called when a presentation ends: the slide the audience was left on is
       * the one the author wants to edit, and neither pane's scroll position
       * says where that is.
       *
       * Two things make this harder than reading an anchor, and the first
       * attempt fell into both. The presentation is usually fullscreen, and
       * leaving it is asynchronous -- `exitFullscreen` has not taken effect
       * when `stopPresenting` returns, so a measurement taken there answers
       * for a layout that is about to be thrown away. And the slide view
       * scrolls the preview to the slide just before announcing it, so the
       * preview's scroll event arrives *after* this handler and asks the sync
       * to move the source again, from measurements taken while one slide in
       * thirty was showing. Which is why the source came back anywhere, and
       * mostly at the end.
       *
       * So the sync is pinned -- the panes stop answering each other -- and
       * the alignment waits for a frame where the document is out of
       * fullscreen and the editor has a height again, giving up after two
       * seconds rather than waiting for ever. Only then are the anchors
       * measured, and only the editor's offset is used, which owes nothing to
       * the preview's layout. The editor then claims the sync, so the preview
       * follows it rather than correcting it.
       */
      toSlide(index) {
        if (!Number.isInteger(index) || index < 0) return;
        if (this.exitFrame) cancelAnimationFrame(this.exitFrame);
        this.pinned = true;
        const deadline = performance.now() + 2000;

        const attempt = () => {
          this.exitFrame = 0;
          const scroller = this.attachEditor();
          const ready = scroller && scroller.clientHeight > 0 && !document.fullscreenElement;
          if (!ready && performance.now() < deadline) {
            this.exitFrame = requestAnimationFrame(attempt);
            return;
          }
          this.pinned = false;
          if (!scroller) return;

          this.anchorCache = null;
          const anchors = this.anchors();
          if (!anchors?.length) return;
          // By element rather than by position: a slide whose source line
          // cannot be resolved has no anchor at all, so the n-th anchor is not
          // always the n-th slide. The index is kept as a fallback.
          const el = this.preview ? slidesOf(this.preview)[index] : null;
          const anchor = anchors.find((a) => a.slide === el) ?? anchors[index];
          if (!anchor) return;

          this.claim("editor");
          scroller.scrollTop = Math.max(0, anchor.editor);
          // And the preview on the same slide. The slide view scrolled it
          // already, but from inside a presentation it was still fullscreen;
          // this is measured on the pane as it now is. The editor holds the
          // sync, so the scroll this causes is not read back as a gesture.
          if (this.preview) this.preview.scrollTop = Math.max(0, anchor.preview);
          this.last = { who: "exit", line: anchor.line, to: scroller.scrollTop };
        };

        this.exitFrame = requestAnimationFrame(attempt);
      }

      attach(el, onScroll, onGesture) {
        el.addEventListener("scroll", onScroll, { passive: true });
        el.addEventListener("wheel", onGesture, { passive: true });
        el.addEventListener("touchstart", onGesture, { passive: true });
        el.addEventListener("mousedown", onGesture, { passive: true });
      }

      detach(el, onScroll, onGesture) {
        el.removeEventListener("scroll", onScroll);
        el.removeEventListener("wheel", onGesture);
        el.removeEventListener("touchstart", onGesture);
        el.removeEventListener("mousedown", onGesture);
      }

      attachEditor() {
        const scroller = editorScroller(this.view);
        if (scroller === this.scroller) return scroller;
        if (this.scroller) this.detach(this.scroller, this.onEditorScroll, this.onEditorGesture);
        this.scroller = scroller;
        if (scroller) this.attach(scroller, this.onEditorScroll, this.onEditorGesture);
        return scroller;
      }

      attachPreview() {
        const preview = text.preview.peek();
        if (preview === this.preview) return preview;
        if (this.preview) {
          this.detach(this.preview, this.onPreviewScroll, this.onPreviewGesture);
          this.preview.removeEventListener("mystral-slides-exit", this.onSlidesExit);
        }
        this.preview = preview;
        if (preview) {
          this.attach(preview, this.onPreviewScroll, this.onPreviewGesture);
          preview.addEventListener("mystral-slides-exit", this.onSlidesExit);
        }
        return preview;
      }

      /**
       * One anchor per slide, measured in both panes.
       *
       * Cached for a quarter of a second, and that is sound rather than a
       * compromise: both offsets are kept in their pane's *scroll*
       * coordinates, which scrolling does not change. Only a re-render or a
       * resize can move them, and neither happens while a scroll is in
       * flight.
       */
      anchors() {
        const now = performance.now();
        if (this.anchorCache && now - this.anchorsAt < 250) return this.anchorCache;

        const preview = this.attachPreview();
        const scroller = this.attachEditor();
        const lineMap = text.lineMap;
        if (!preview || !scroller || !lineMap) return null;

        // In two passes: the first lines in document order, then the cut
        // above each one. The order is what bounds the walk -- a slide may
        // not reach past the one before it -- so it has to be settled before
        // any of them is moved up.
        const seen = [];
        for (const slide of slidesOf(preview)) {
          const line = lineOfSlide(slide, lineMap);
          if (line) seen.push({ line, slide });
        }
        seen.sort((a, b) => a.line - b.line);

        const doc = this.view.state.doc;
        const found = [];
        seen.forEach(({ line, slide }, i) => {
          const start = slideStart(doc, line, seen[i - 1]?.line ?? 0);
          const editor = editorOffsetOf(this.view, start);
          if (editor === null) return;
          found.push({ line: start, editor, preview: previewOffsetOf(preview, slide), slide });
        });
        this.anchorCache = found;
        this.anchorsAt = now;
        return found;
      }

      schedule(who) {
        // While a presentation is being left, neither pane is in a state to
        // say anything useful about the other; `toSlide` has the last word.
        if (this.pinned) return;
        if (!this.mine(who)) return;
        this.claim(who);
        if (this.frame) return;
        this.frame = requestAnimationFrame(() => {
          this.frame = 0;
          this.align(who);
        });
      }

      align(who) {
        if (this.pinned) return;
        const anchors = this.anchors();
        if (!anchors?.length) return;
        const preview = this.preview;
        const scroller = this.scroller;
        if (!preview || !scroller) return;

        const follower = who === "preview" ? scroller : preview;
        const anchor = chooseAnchor(anchors, who, (who === "preview" ? preview : scroller).scrollTop);
        if (!anchor) return;
        const to = Math.max(0, who === "preview" ? anchor.editor : anchor.preview);
        this.last = { who, line: anchor.line, to };
        follower.scrollTop = to;
      }

      update(update) {
        // A render replaces the chunks, so the measurements taken against the
        // previous ones answer for elements that are no longer there.
        if (update.docChanged || update.geometryChanged) this.anchorCache = null;
        this.attachPreview();
        this.attachEditor();
      }

      destroy() {
        if (this.frame) cancelAnimationFrame(this.frame);
        if (this.exitFrame) cancelAnimationFrame(this.exitFrame);
        if (this.scroller) this.detach(this.scroller, this.onEditorScroll, this.onEditorGesture);
        if (this.preview) {
          this.detach(this.preview, this.onPreviewScroll, this.onPreviewGesture);
          this.preview.removeEventListener("mystral-slides-exit", this.onSlidesExit);
        }
        if (globalThis.mystralSlideSync) delete globalThis.mystralSlideSync;
      }
    },
  );
