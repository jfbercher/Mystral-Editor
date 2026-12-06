import { Annotation } from "@codemirror/state";

/**
 * Marks folds which the editor performs on its own, so that they are not
 * treated as user actions -- chiefly, so that the view does not take the
 * focus for them.
 *
 * In a module of its own because the preview and the outline both fold
 * through the editor, and both would otherwise have to import it from
 * `extensions/index.js`, which imports `text.js` back: the circle that once
 * left a styled component reading an uninitialised binding at startup.
 */
export const programmaticFold = Annotation.define();
