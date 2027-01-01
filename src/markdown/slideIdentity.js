/**
 * Giving a slide a name of its own.
 *
 * Ink has to come back onto the slide it was drawn on, a year later, after
 * the deck has been edited -- a slide inserted in the middle, a paragraph
 * rewritten, two slides swapped. Rank cannot do that, and a fingerprint of
 * the text dies at the first corrected comma. So a slide that has been
 * annotated is given an identifier, written into the document as a comment:
 *
 *     % id: 3f2a8c1e-...
 *
 * mystmd drops comments from every output, so the identifier shows up
 * nowhere: not in a site, not in a PDF, not in the deck exported as HTML. It
 * travels with the file through git and through mail, which a note kept
 * beside the document could not do, and it is read back by the same scan
 * that reads a slide's other settings.
 *
 * The price is that annotating a slide modifies the document -- one undo
 * step, and a line the author did not write. `% bookmark` already asks the
 * same of its users, and for the same reason: a position recorded elsewhere
 * drifts away from the text, a position written in the text cannot.
 *
 * ## When this runs
 *
 * Never while projecting. Writing into the document re-renders the slide,
 * which replaces its element -- and the ink lives in that element. So the
 * identifiers are written when the projection ends, in one transaction, and
 * the ink is laid back on the slides afterwards.
 */

/**
 * A blank slide, written after the one being shown.
 *
 * For the moment in a talk when the question asked is not on any slide and
 * the answer wants a clean surface: a page to write on, in the deck, where
 * it will still be tonight. It is born with a name of its own, so the ink
 * drawn on it has something to hold on to from the first stroke.
 *
 * Placed just before the next slide begins, or at the end of the document
 * when there is no next. The next slide's own first line says where that is,
 * the same way `assignSlideIds` finds a slide it is about to name: the chunk
 * records were made before this transaction and cannot be trusted about
 * lines, only about text.
 */
export function insertSlideAfter({ view, chunks, nextEl, marker = "+++", ruled }) {
  const doc = view.state.doc;
  const id = freshId();
  // Lines to write between, when the deck has said it wants them. Written
  // into the new slide rather than assumed by the view, so the slide carries
  // its own guide: it keeps it when the deck's habit changes, and any slide
  // can be given or relieved of one by hand afterwards.
  //
  // No default of its own, deliberately: how many lines a deck wants is a
  // setting, resolved in one place, and a figure written here too would be a
  // second answer to the same question -- the one that goes stale. Nothing
  // asked is nothing drawn, which is what an absent argument already says.
  const guide = Number(ruled) >= 1 ? `% ruled: ${Math.round(Number(ruled))}\n` : "";
  const body = `${marker}\n\n% id: ${id}\n${guide}\n`;
  const next = recordFor(nextEl, chunks);
  let at = doc.length;
  if (next) {
    const text = (next.text ?? "").replace(/^[ \t]*\n+/, "");
    const line = alignedStart(view, next.startLine, text.split("\n")[0] ?? "");
    if (line) at = doc.line(line).from;
  }
  // A document that does not end in a newline would otherwise have the
  // marker run on from its last word.
  const prefix = at === doc.length && !/\n$/.test(doc.toString().slice(-1)) ? "\n\n" : "";
  view.dispatch({ changes: { from: at, insert: prefix + body } });
  return { id };
}

/** A name no two slides will share. */
function freshId() {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") return crypto.randomUUID();
  // A browser without randomUUID still has to name its slides.
  const bytes = new Uint8Array(16);
  if (typeof crypto !== "undefined" && crypto.getRandomValues) crypto.getRandomValues(bytes);
  else for (let i = 0; i < bytes.length; i += 1) bytes[i] = Math.floor(Math.random() * 256);
  return Array.prototype.map.call(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

/**
 * The line a slide really starts on.
 *
 * `startLine` is close and not always exact, so it is used as a place to
 * look rather than as an answer: the slide's own first line is searched for
 * around it, nearest first. Null when it is not there at all, which is a
 * slide this module will not write into.
 */
function alignedStart(view, startLine, firstLine) {
  const doc = view.state.doc;
  const wanted = firstLine.trim();
  if (!wanted) return null;
  for (let away = 0; away <= 6; away += 1) {
    for (const line of away === 0 ? [startLine] : [startLine - away, startLine + away]) {
      if (line < 1 || line > doc.lines) continue;
      if (doc.line(line).text.trim() === wanted) return line;
    }
  }
  return null;
}

/** The chunk record a rendered slide came from, by the id the renderer gave it. */
function recordFor(chunkEl, chunks) {
  const match = /^html-chunk-(.+)$/.exec(chunkEl?.id ?? "");
  if (!match) return null;
  return (chunks ?? []).find((c) => String(c.id) === match[1]) ?? null;
}

/**
 * Write an identifier into every slide of `wanted` that has none.
 *
 * `wanted` are the rendered slides, `chunks` the records they were rendered
 * from -- carrying the line each one starts at -- and `view` the editor the
 * document is held in. `headInsert` says where in a slide's own text a
 * setting line may go; it is passed in rather than imported so that this
 * module knows nothing of how a slide's head is parsed.
 *
 * Returns what was done: the slides that already had a name, the ones given
 * one, and the ones that could not be placed.
 */
export function assignSlideIds(wanted, { chunks, view, headInsert }) {
  const already = [];
  const assigned = [];
  const lost = [];
  const changes = [];

  for (const chunkEl of wanted ?? []) {
    if (chunkEl?.dataset?.slideId) {
      already.push(chunkEl);
      continue;
    }
    const record = recordFor(chunkEl, chunks);
    if (!record || !Number.isFinite(record.startLine)) {
      lost.push(chunkEl);
      continue;
    }
    // Where the slide really begins, checked rather than computed. The line
    // the record names is counted on its text with the leading blanks taken
    // off, so taking it at face value put the identifier one line too low --
    // after a bullet, inside a fenced block -- where nothing reads it. The
    // slide's own first line says where it is; a few lines of slack around
    // the record's answer is enough to find it, and finding nothing is worth
    // saying rather than writing into the middle of a paragraph.
    const body = (record.text ?? "").replace(/^[ \t]*\n+/, "");
    const first = body.split("\n")[0] ?? "";
    const start = alignedStart(view, record.startLine, first);
    if (!start) {
      lost.push(chunkEl);
      continue;
    }
    const lineNumber = start + headInsert(body);
    if (lineNumber < 1 || lineNumber > view.state.doc.lines + 1) {
      lost.push(chunkEl);
      continue;
    }
    const id = freshId();
    const line = view.state.doc.line(lineNumber);
    changes.push({ from: line.from, insert: `% id: ${id}\n` });
    assigned.push({ el: chunkEl, id });
  }

  // One transaction: one undo step for the speaker, and one re-render for the
  // document, rather than one of each per slide.
  if (changes.length) view.dispatch({ changes });
  return { already, assigned, lost };
}
