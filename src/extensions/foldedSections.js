import { EditorView } from "codemirror";
import { foldEffect, foldedRanges, unfoldEffect } from "@codemirror/language";

/**
 * Whether a fold was placed or lifted by this update.
 *
 * The same test as `folded` in index.js, written again rather than imported:
 * index.js imports this module, and a circle between the two would evaluate
 * one of them before the other was ready -- the trap that once left
 * `styled(CodeEditor)` reading an uninitialised binding at startup.
 */
const foldChanged = (update) => update.transactions.some((tr) => tr.effects.some((e) => e.is(foldEffect) || e.is(unfoldEffect)));

/**
 * The headings whose section is folded in the editor, as a signal.
 *
 * One source of truth for two views of the same thing: a section folded in
 * the text and the same section collapsed in the outline are not two states
 * to keep in step, they are one. The outline reads this signal and writes
 * back through the editor's own fold effects, so neither can drift.
 *
 * What is published is the start of the heading *line*, which is what the
 * outline addresses its entries by. CodeMirror's heading fold begins at the
 * end of that line -- the title itself stays readable -- so the line is read
 * back from the range's start.
 *
 * Only when it changes: assigning the signal re-renders the panel, and a
 * document where nothing is folded would otherwise announce its empty set at
 * every keystroke.
 */
export const trackFoldedSections = (foldedSections) =>
  EditorView.updateListener.of((update) => {
    // Edits move folds without touching them, so the document counts too.
    if (!foldChanged(update) && !update.docChanged) return;

    const starts = [];
    for (const cursor = foldedRanges(update.state).iter(0); cursor.value; cursor.next()) {
      starts.push(update.state.doc.lineAt(cursor.from).from);
    }

    const previous = foldedSections.peek();
    if (previous.length === starts.length && previous.every((pos, i) => pos === starts[i])) return;
    foldedSections.value = starts;
  });
