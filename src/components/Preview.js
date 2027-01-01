import styled, { css } from "styled-components";

/** A right-angle chevron, drawn rather than typeset - the `⌄` and `›` glyphs used by CodeMirror
 * sit at different heights in the font, so as a pair they always look misaligned. Rotating one
 * shape keeps both states identical. Callers set the size and rotate `closed` by -45deg. */
export const FoldChevron = css`
  display: flex;
  align-items: center;
  justify-content: center;
  color: var(--editor-gutter-fg);
  cursor: pointer;
  user-select: none;

  &::before {
    content: "";
    width: 4px;
    height: 4px;
    border-right: 1.5px solid currentColor;
    border-bottom: 1.5px solid currentColor;
    transform: rotate(45deg) translate(-0.75px, -0.75px);
  }
`;

export const MdStyles = css`
  p {
    margin-top: 0px;
    line-height: 1.3em;
    display: block;

    a {
      display: inline;
    }
  }

  a {
    color: var(--accent-dark);
    word-break: break-word;
  }

  h1,
  h2,
  h3,
  h4,
  h5,
  h6 {
    font-weight: bold;
    line-height: 1.5;
    margin: 1em 0;
  }
  h1 {
    font-size: 1.8em;
  }
  h2 {
    font-size: 1.5em;
  }
  h3 {
    font-size: 1.25em;
  }
  h4 {
    font-size: 1.15em;
  }
  h5 {
    font-size: 1.1em;
  }
  h6 {
    font-size: 1em;
  }

  hr {
    height: 1px;
    margin: 16px 0;
    background-color: var(--gray-500);
    border: 0 none;
  }

  /* A fragment marker -- "----", or "++++" which is rewritten to it -- divides
     the reveals of a slide and says nothing about a continuous document. Drawn
     here as an ordinary rule it would be a line nobody asked for, and a line
     that cuts in two the list it was written inside. So it is hidden outside
     the deck, and the list it cut is given back the spacing of the single list
     it was written as, as the slide view does. The slide view restyles the
     same element as the numbered marker drawn in the slide's left padding. */
  hr.fragment-break {
    display: none;
  }

  hr.fragment-break + :is(ul, ol) {
    margin-top: 0;
  }

  :is(ul, ol):has(+ hr.fragment-break) {
    margin-bottom: 0;
  }

  code,
  pre {
    border-radius: var(--border-radius);
    background-color: var(--editor-bg);
  }
  code {
    padding: 0.1em 0.4em;
    font-family: monospace;
    font-size: 0.9em;
    border: none;
  }
  pre {
    white-space: pre-wrap;
    padding: 16px;
    & > code {
      padding: 0px;
    }
  }
  details > summary {
    display: list-item;
    cursor: pointer;
  }

  /* A slide-vspace comment adjusts a slide's layout and nothing else; outside
     the deck it is not an error, it is simply nothing. SlideStyles turns it
     on. (No backticks in here: this stylesheet is a template literal.) */
  .myst-slide-vspace {
    display: none;
  }

  /* NEW VERSION */
  // ============================================================
  // ADMONITIONS
  // ============================================================

  aside.admonition,
  details.admonition {
    display: block;
    border-radius: var(--border-radius);
    border: var(--border-2) solid var(--green-500);
    margin-bottom: 16px;

    /* A floated figure inside the box has to be contained by it. A plain block
     is not a block formatting context, so a figure taller than the text beside
     it was drawn straight through the bottom border -- the box being sized by
     its text alone.

     A clearing pseudo-element rather than display:flow-root, which would do the
     same job: a details element carries its open and closed behaviour on its
     own display, and an empty block at the end of the box disturbs nothing.
     (No backticks in here: this stylesheet lives in a template literal, and
     one of them ends it.) */
    &::after {
      content: "";
      display: block;
      clear: both;
    }

    /* The inset of everything the box holds, title included.
     Proportional, not in pixels: a list marker is drawn outside the padding
     box and is sized in em, so it eats into this inset. A fixed inset stayed
     put while the marker grew with the zoom, until the marker had eaten the
     ten pixels and the bullets came out through the border. 0.625em is those
     same ten pixels at the default size, and keeps being them afterwards. */
    --admonition-inset: 0.625em;

    /* The room a list keeps for its marker, on top of the inset.

     It cannot be made exact. A marker set outside sits in a box the browser
     sizes itself, and part of that width does not follow the font: whatever
     reserve is written here, the markers align at one size only, drifting left
     of the text above them at larger sizes and right of it at smaller ones --
     the sign of the error changing, which is the proof that no value in em can
     answer. 1.625em was measured to sit right at reading size, where a numeral
     and its gap take about 26 pixels.

     Aligning them exactly would mean placing the markers from here, with
     counters and a ::before, and that buys alignment at the price of the
     browser's own numbering -- a list with a start or a type of its own would
     renumber itself from one. Not a trade worth making for a few pixels in a
     preview.

     Tune this one number if the markers look too far in or too far out; the
     inset above is not the one to touch. */
    --admonition-marker: 1.625em;

    // Contenu interne
    .admonition {
      margin: 0 22px 14px 22px;
    }

    // Texte
    & > p {
      padding: var(--admonition-inset);
      margin-bottom: 0;
    }

    /* The box's inset was carried by the paragraphs alone. Anything else placed
     directly in an admonition -- a list, a quote, a table, a code block -- got
     none of it and sat against the border, and had no air above it when
     nothing preceded it. The inset belongs to the content, whatever the
     content is made of.

     The lists keep room for their markers on top of the inset; see
     --admonition-marker above. */
    & > ul,
    & > ol {
      padding-left: calc(var(--admonition-inset) + var(--admonition-marker));
      padding-right: var(--admonition-inset);
    }

    & > blockquote,
    & > table,
    & > pre,
    & > dl {
      margin-left: var(--admonition-inset);
      margin-right: var(--admonition-inset);
    }

    /* First in the box, under the title: the paragraphs' own top padding is
     what spaces the others, and the first child has nothing above it. */
    & > header + :is(ul, ol, blockquote, table, pre, dl),
    & > summary.admonition-title + :is(ul, ol, blockquote, table, pre, dl) {
      margin-top: var(--admonition-inset);
    }

    // ==========================================================
    // HEADER <aside> / SUMMARY <details>
    // ==========================================================

    & > header,
    & > summary.admonition-title {
      /* Same inset as the body, so the title stays aligned with the text under
       it at any zoom. */
      padding: var(--admonition-inset);
      color: white;
      font-weight: bold;
      background: var(--green-500);
      display: flex;
      align-items: center;
    }

    // ==========================================================
    // ASIDE
    // ==========================================================

    & > header {
      &::before {
        margin-right: 0.3em;
        display: flex;
        align-items: center;
      }
    }

    /* The icon, sized in em so that it follows the type.

     Each kind of admonition sets its own icon below. They used to be a
     content: url() holding an SVG that declares width='16' height='16',
     and an image put there is painted at that intrinsic size whatever
     width and height the pseudo-element is given -- measured in Chromium:
     16 by 16 at a font-size of 28, with or without the display:flex these
     rules carry. The box grows, the drawing does not. It goes unnoticed at
     a document's 16 pixels and shows on a slide, where the prose is set at
     28 and the icon stays a 16-pixel stamp beside it.

     So the icons are background images instead, which background-size does
     scale: same measurement, 28 by 28. The sizes below are in em rather
     than pixels so that an ordinary document keeps exactly the icon it has
     today. No padding on these boxes: the background is painted over the
     padding box, so padding would inflate the icon -- the gap to the title
     is a margin.

     (No back-quotes in this comment: a styled component is a tagged
     template, and one would close it.) */
    & > header::before,
    & > summary.admonition-title::before {
      width: 1em;
      height: 1em;
      background-size: contain;
      background-repeat: no-repeat;
      background-position: center;
      flex: none;
    }

    // ==========================================================
    // DETAILS
    // ==========================================================

    & > summary.admonition-title {
      cursor: pointer;
      list-style: none;
      gap: 5px;

      // Firefox / navigateurs modernes
      &::marker {
        display: none;
        content: "";
      }

      // Chrome / Safari
      &::-webkit-details-marker {
        display: none;
      }

      // Chevron
      &::after {
        content: "❯";
        margin-left: auto;
        transition: transform 0.2s ease;
      }
    }

    // Rotation du chevron lorsque <details open>
    &:open > summary.admonition-title::after {
      transform: rotate(90deg);
    }

    // ==========================================================
    // NO ICON
    // ==========================================================

    &.no-icon {
      & > header::before,
      & > summary.admonition-title::before {
        content: none !important;
        display: none !important;
      }
    }

    // ==========================================================
    // NOTE
    // ==========================================================

    &.note {
      border-color: var(--accent);

      & > header,
      & > summary.admonition-title {
        background-color: var(--accent);
      }

      & > header::before,
      & > summary.admonition-title::before {
        content: "";
        background-image: url("data:image/svg+xml,%3Csvg style='color: white' xmlns='http://www.w3.org/2000/svg' width='16' height='16' fill='currentColor' class='bi bi-pencil' viewBox='0 0 16 16'%3E%3Cpath d='M12.146.146a.5.5 0 0 1 .708 0l3 3a.5.5 0 0 1 0 .708l-10 10a.5.5 0 0 1-.168.11l-5 2a.5.5 0 0 1-.65-.65l2-5a.5.5 0 0 1 .11-.168l10-10zM11.207 2.5 13.5 4.793 14.793 3.5 12.5 1.207 11.207 2.5zm1.586 3L10.5 3.207 4 9.707V10h.5a.5.5 0 0 1 .5.5v.5h.5a.5.5 0 0 1 .5.5v.5h.293l6.5-6.5zm-9.761 5.175-.106.106-1.528 3.821 3.821-1.528.106-.106A.5.5 0 0 1 5 12.5V12h-.5a.5.5 0 0 1-.5-.5V11h-.5a.5.5 0 0 1-.468-.325z' fill='white'%3E%3C/path%3E%3C/svg%3E");
        margin-right: 1.2em;
        display: flex;
        align-items: center;
      }
    }

    // ==========================================================
    // WARNING
    // ==========================================================

    &.warning {
      border: 3px solid var(--orange-500);

      & > header,
      & > summary.admonition-title {
        background-color: var(--orange-500);
      }

      & > header::before,
      & > summary.admonition-title::before {
        content: "";
        background-image: url("data:image/svg+xml,%3Csvg style='color: white' xmlns='http://www.w3.org/2000/svg' width='16' height='16' fill='currentColor' class='bi bi-exclamation-triangle' viewBox='0 0 16 16'%3E%3Cpath d='M7.938 2.016A.13.13 0 0 1 8.002 2a.13.13 0 0 1 .063.016.146.146 0 0 1 .054.057l6.857 11.667c.036.06.035.124.002.183a.163.163 0 0 1-.054.06.116.116 0 0 1-.066.017H1.146a.115.115 0 0 1-.066-.017.163.163 0 0 1-.054-.06.176.176 0 0 1 .002-.183L7.884 2.073a.147.147 0 0 1 .054-.057zm1.044-.45a1.13 1.13 0 0 0-1.96 0L.165 13.233c-.457.778.091 1.767.98 1.767h13.713c.889 0 1.438-.99.98-1.767L8.982 1.566z' fill='white'%3E%3C/path%3E%3Cpath d='M7.002 12a1 1 0 1 1 2 0 1 1 0 0 1-2 0zM7.1 5.995a.905.905 0 1 1 1.8 0l-.35 3.507a.552.552 0 0 1-1.1 0L7.1 5.995z' fill='white'%3E%3C/path%3E%3C/svg%3E");
        margin-right: 0.3em;
        display: flex;
        align-items: center;
      }
    }

    // ==========================================================
    // THEOREM
    // ==========================================================

    /* The theorem-like statements of the proof family: one counter each (see
     PROOF_FAMILY in config-defaults.js), but one and the same box. */
    &.theorem,
    &.corollary,
    &.proposition,
    &.property,
    &.axiom,
    &.conjecture,
    &.observation,
    &.criterion,
    &.assumption {
      border: 3px solid var(--blue-50);

      & > header,
      & > summary.admonition-title {
        background-color: var(--blue-50);
        color: var(--gray-900);
      }
    }

    // ==========================================================
    // EXERCISE
    // ==========================================================

    &.exercise {
      border: 3px solid var(--blue-200);

      & > header,
      & > summary.admonition-title {
        background-color: var(--blue-200);
        color: var(--gray-900);
      }

      & > header::before,
      & > summary.admonition-title::before {
        content: "";
        background-image: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='16' height='16' fill='currentColor' class='bi bi-pencil-square' viewBox='0 0 16 16'%3E %3Cpath d='M15.502 1.94a.5.5 0 0 1 0 .706L14.459 3.69l-2-2L13.502.646a.5.5 0 0 1 .707 0l1.293 1.293zm-1.75 2.456-2-2L4.939 9.21a.5.5 0 0 0-.121.196l-.805 2.414a.25.25 0 0 0 .316.316l2.414-.805a.5.5 0 0 0 .196-.12l6.813-6.814z'/%3E %3Cpath fill-rule='evenodd' d='M1 13.5A1.5 1.5 0 0 0 2.5 15h11a1.5 1.5 0 0 0 1.5-1.5v-6a.5.5 0 0 0-1 0v6a.5.5 0 0 1-.5.5h-11a.5.5 0 0 1-.5-.5v-11a.5.5 0 0 1 .5-.5H9a.5.5 0 0 0 0-1H2.5A1.5 1.5 0 0 0 1 2.5z'/%3E %3C/svg%3E");
        margin-right: 0.3em;
        display: flex;
        align-items: center;
      }
    }

    &.solution {
      border: 3px solid var(--blue-100);

      & > header,
      & > summary.admonition-title {
        background-color: var(--blue-100);
        color: var(--gray-900);
      }

      & > header::before,
      & > summary.admonition-title::before {
        content: "";
        background-image: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='16' height='16' fill='currentColor' class='bi bi-chat-square-dots' viewBox='0 0 16 16'%3E %3Cpath d='M14 1a1 1 0 0 1 1 1v8a1 1 0 0 1-1 1h-2.5a2 2 0 0 0-1.6.8L8 14.333 6.1 11.8a2 2 0 0 0-1.6-.8H2a1 1 0 0 1-1-1V2a1 1 0 0 1 1-1zM2 0a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h2.5a1 1 0 0 1 .8.4l1.9 2.533a1 1 0 0 0 1.6 0l1.9-2.533a1 1 0 0 1 .8-.4H14a2 2 0 0 0 2-2V2a2 2 0 0 0-2-2z'/%3E %3Cpath d='M5 6a1 1 0 1 1-2 0 1 1 0 0 1 2 0m4 0a1 1 0 1 1-2 0 1 1 0 0 1 2 0m4 0a1 1 0 1 1-2 0 1 1 0 0 1 2 0'/%3E %3C/svg%3E");
        margin-right: 0.3em;
        display: flex;
        align-items: center;
      }
    }

    // ==========================================================
    // TIP / HINT
    // ==========================================================

    &.tip,
    &.hint {
      & > header::before,
      & > summary.admonition-title::before {
        content: "";
        background-image: url("data:image/svg+xml,%3Csvg style='color: white' width='16' height='16' viewBox='0 0 16 16' fill='none' xmlns='http://www.w3.org/2000/svg'%3E%3Cpath d='M7 0V2H8V0H7Z' fill='white'%3E%3C/path%3E%3Cpath d='M3.35355 3.64645L1.85355 2.14645L1.14645 2.85355L2.64645 4.35355L3.35355 3.64645Z' fill='white'%3E%3C/path%3E%3Cpath d='M12.3536 4.35355L13.8536 2.85355L13.1464 2.14645L11.6464 3.64645L12.3536 4.35355Z' fill='white'%3E%3C/path%3E%3Cpath d='M7.49998 3C5.52977 3 3.85938 4.44872 3.58075 6.39913L3.5707 6.46949C3.41148 7.58398 3.73042 8.64543 4.36009 9.45895C4.74345 9.95426 5 10.427 5 10.9013V12.5C5 12.7761 5.22386 13 5.5 13H9.5C9.77614 13 10 12.7761 10 12.5V10.9013C10 10.427 10.2565 9.95423 10.6399 9.45893C11.2696 8.64541 11.5885 7.58397 11.4293 6.4695L11.4192 6.39914C11.1406 4.44873 9.4702 3 7.49998 3Z' fill='white'%3E%3C/path%3E%3Cpath d='M0 8H2V7H0V8Z' fill='white'%3E%3C/path%3E%3Cpath d='M13 8H15V7H13V8Z' fill='white'%3E%3C/path%3E%3Cpath d='M6 15H9V14H6V15Z' fill='white'%3E%3C/path%3E%3C/svg%3E");
        margin-right: 0.3em;
        display: flex;
        align-items: center;
      }
    }

    // ==========================================================
    // IMPORTANT
    // ==========================================================

    &.important {
      & > header::before,
      & > summary.admonition-title::before {
        content: "";
        background-image: url("data:image/svg+xml,%3Csvg style='color: white' xmlns='http://www.w3.org/2000/svg' width='16' height='16' viewBox='0 0 24 24'%3E%3Cpath d='M18 16v-5c0-3.07-1.64-5.64-4.5-6.32V4c0-.83-.67-1.5-1.5-1.5s-1.5.67-1.5 1.5v.68C7.63 5.36 6 7.92 6 11v5l-2 2v1h16v-1l-2-2zm-5 0h-2v-2h2v2zm0-4h-2V8h2v4zm-1 10c1.1 0 2-.9 2-2h-4c0 1.1.89 2 2 2z' fill='white'%3E%3C/path%3E%3C/svg%3E");
        margin-right: 0.3em;
        display: flex;
        align-items: center;
      }
    }

    // ==========================================================
    // DIRECTIVE UNHANDLED / ERROR
    // ==========================================================

    &.directive-unhandled,
    &.directive-error {
      margin-bottom: 1em;

      & > header {
        padding: 10px;
        color: white;

        mark {
          background: transparent;
          font-weight: bold;
          color: inherit;
        }

        code {
          background: transparent;
          font-family: "Lato", sans-serif;
          font-weight: bold;
          padding: 0;
          margin-left: 0.3em;
        }
      }

      pre {
        background-color: var(--panel-bg);
        margin: 0;
        font-family: "Lato", sans-serif;
      }
    }

    &.directive-unhandled {
      border: 3px solid var(--gray-700);

      & > header {
        background-color: var(--gray-700);
      }
    }

    &.directive-error {
      border: 3px solid var(--error-bg);

      & > header {
        background-color: var(--error-bg);
      }
    }
  }

  // A {raw} block: a literal destined for one output format. Deliberately not
  // under the aside.admonition rule above -- it is not an admonition, and
  // the frame it needs is the opposite of that one's: no alarm, no icon, just
  // the content as it stands and the name of the format it is written for.
  aside.directive-raw {
    margin-bottom: 1em;
    border: 1px solid var(--border);
    border-radius: var(--border-radius);
    overflow: hidden;

    & > header {
      padding: 4px 10px;
      background-color: var(--panel-bg);
      border-bottom: 1px solid var(--border);
      font-size: 0.85em;

      mark {
        background: transparent;
        color: var(--gray-500);
        font-weight: bold;
        letter-spacing: 0.04em;
        text-transform: uppercase;
      }

      code {
        background: transparent;
        padding: 0;
        margin-left: 0.5em;
        color: var(--accent);
        font-weight: bold;
      }
    }

    pre {
      margin: 0;
      border: none;
      border-radius: 0;
      background-color: var(--editor-bg);

      code {
        background: transparent;
        color: var(--tok-comment);
      }
    }
  }

  // ============================================================
  // CAS PARTICULIER : ANCIENNES ADMONITIONS <aside>
  // ============================================================

  aside[class="admonition"] {
    .admonition {
      margin-top: 14px;
    }
  }
  // END NEW VERSION

  sup,
  sub,
  numref {
    line-height: 0;
  }

  abbr {
    letter-spacing: 0.1em;
    font-weight: bold;
  }

  img {
    max-width: 100%;
    height: auto;
    display: block;
    margin-left: auto;
    margin-right: auto;
  }

  /* Compact lists — match Inline projection (was 40px + 0.5em gaps). */
  li {
    margin: 0;
    line-height: 1.3em;
    p {
      margin: 0;
      padding: 0;
    }
  }
  ul,
  ol {
    list-style: revert;
    list-style-position: outside;
    margin: 0;
    padding-top: 0;
    padding-bottom: 0;
    padding-left: 1.25em;
  }
  ul ul,
  ol ol,
  ul ol,
  ol ul {
    padding-left: 1.5em;
  }
  /* Add a space after the "main" lists without disrupting nested lists. */
  ul,
  ol {
    margin: 0 0 1em;
    padding-left: 1.25em;
  }

  li > ul,
  li > ol {
    margin-bottom: 0;
  }

  blockquote {
    border-left: 5px solid var(--green-500);
    margin-left: 0;
    margin-top: 0;
    padding-left: 12px;
  }

  table {
    border-spacing: 0;
    margin: 20px 0 20px 0;
  }
  th,
  td {
    padding: 20px;
    text-align: left;
    border-right: 1px solid var(--gray-500);
    border-bottom: 1px solid var(--gray-500);
  }
  th {
    /*background: var(--gray-900);*/
    background-color: var(--editor-bg);
    border-top: 1px solid var(--gray-500);
    color: var(--char-col);

    &:first-of-type {
      border-top-left-radius: var(--border-radius);
      border-left: 1px solid var(--gray-500);
    }

    &:last-of-type {
      border-top-right-radius: var(--border-radius);
    }
  }
  td {
    &:first-of-type {
      border-left: 1px solid var(--gray-500);
    }

    p:last-of-type {
      margin-bottom: 0;
    }
  }
  table:not(:has(thead)) > tbody > tr:first-of-type > td {
    border-top: 1px solid var(--gray-500);

    &:first-of-type {
      border-top-left-radius: var(--border-radius);
    }

    &:last-of-type {
      border-top-right-radius: var(--border-radius);
    }
  }
  tr {
    &:nth-child(2n + 2) {
      background: var(--table-br-2);
    }

    &:last-of-type {
      td {
        &:first-of-type {
          border-bottom-left-radius: var(--border-radius);
        }

        &:last-of-type {
          border-bottom-right-radius: var(--border-radius);
        }
      }
    }
  }

  .cm-previewFocus {
    display: ${(props) => (props.mode === "Both" ? "block" : "none")};
  }

  [data-fold] {
    position: relative;
  }

  /* The same marker as in the editor gutter. */
  .myst-fold-arrow {
    ${FoldChevron}
    position: absolute;
    right: 100%;
    margin-right: 4px;
    top: 50%;
    width: 12px;
    height: 12px;
    margin-top: -6px;
    opacity: 0;
  }

  [data-fold]:hover .myst-fold-arrow,
  [data-fold="closed"] .myst-fold-arrow {
    opacity: 1;
  }

  [data-fold="closed"] .myst-fold-arrow::before {
    transform: rotate(-45deg) translate(-0.75px, -0.75px);
  }

  .myst-folded {
    display: none !important;
  }

  /* Folds are a reading aid, a printout should still contain the whole document. */
  @media print {
    .myst-folded {
      display: revert;
    }
  }

  .mermaid {
    background-color: transparent;
    padding: 0;
    display: flex;
    justify-content: center;
  }

  input[type="checkbox"] {
    margin: 0;
    margin-right: 8px;
    /* The default baseline alignment of a form control is engine-dependent
       (WKWebView under Tauri sits lower than Blink), so align on the middle of
       the x-height instead of nudging the baseline by a fixed amount. */
    vertical-align: middle;
  }

  /* A task item carries its own box: drop the list marker, as mystmd does. */
  li:has(> label > input[type="checkbox"]) {
    list-style: none;
  }

  /* Centred as a block, read as a paragraph.
     Centring the text centres every line, which is right for a caption of
     a few words and wrong as soon as it runs to two lines: a ragged centred
     paragraph is read line by line rather than as a sentence. The box is
     therefore made as wide as its content and no wider, up to the width of
     the figure, and centred by its margins -- so a short caption still sits
     under the middle of the image, while a long one fills the width and is
     read from the left like any other text.
     Written here rather than in preview.css on purpose: MdStyles is nested
     one level deeper inside the inline preview, where a rule of its own would
     have to outweigh this one in both places. */
  figcaption {
    text-align: left;
    width: fit-content;
    max-width: 100%;
    margin-inline: auto;
    margin-top: 12px;
    /* A multiple of the text it sits under, so it follows the document, the
       slide and the zoom without being set again. The variable is published
       by the editor from captionFontSize, and may be set again on a slide or
       on one figure, both of which are ancestors of this element. */
    font-size: var(--caption-font, 1em);
  }

  table > caption {
    font-size: var(--caption-font, 1em);
  }

  // Alignement
  table.align-center {
    width: max-content;
    margin-inline: auto;
  }

  table.align-left {
    width: max-content;
    margin-inline-end: auto;
  }

  table.align-right {
    width: max-content;
    margin-inline-start: auto;
  }

  figure.align-left {
    margin-inline: 0 auto;
  }

  figure.align-right {
    margin-inline: auto 0;
  }

  figure.align-center {
    margin-inline: auto;
  }

  img.align-right {
    margin-left: auto;
    margin-right: 0;
  }

  img.align-left {
    margin-left: 0;
    margin-right: auto;
  }

  img.align-center {
    margin-left: auto;
    margin-right: auto;
  }

  /* highlight.js theme — uses CSS vars for automatic light/dark support */
  .hljs-keyword,
  .hljs-selector-tag,
  .hljs-tag {
    color: var(--tok-keyword);
    font-weight: bold;
  }
  .hljs-string,
  .hljs-doctag,
  .hljs-template-variable,
  .hljs-template-tag {
    color: var(--tok-string);
  }
  .hljs-comment,
  .hljs-quote {
    color: var(--tok-comment);
    font-style: italic;
  }
  .hljs-number,
  .hljs-regexp {
    color: var(--tok-number);
  }
  .hljs-literal {
    color: var(--tok-bool);
  }
  .hljs-title,
  .hljs-title.function_,
  .hljs-title.function_.invoke__,
  .hljs-built_in {
    color: var(--tok-function);
  }
  .hljs-title.class_,
  .hljs-class .hljs-title,
  .hljs-type {
    color: var(--tok-classname);
  }
  .hljs-params {
    color: var(--tok-property);
  }
  .hljs-attr {
    color: var(--accent-dark);
  }
  .hljs-variable,
  .hljs-name {
    color: var(--tok-property);
  }
  .hljs-symbol,
  .hljs-bullet,
  .hljs-meta {
    color: var(--tok-atom);
  }
  .hljs-section {
    color: var(--tok-keyword);
    font-weight: bold;
  }
  .hljs-deletion {
    color: #d73a49;
  }
  .hljs-addition {
    color: #22863a;
  }
  .hljs-emphasis {
    font-style: italic;
  }
  .hljs-strong {
    font-weight: bold;
  }
`;

/**
 * The slide view.
 *
 * A slide is a render chunk -- `splitTextForSlides` cuts the text where the
 * slides are cut -- so the whole view is this stylesheet plus the measurements
 * `slidesView.js` writes as attributes and custom properties. Nothing is
 * moved, which is what lets a cell keep its editor, its output and its kernel
 * while the document is typed.
 *
 * The box is laid out at its nominal size and optically reduced by `scale()`,
 * so text wraps here exactly as it will wrap on the projector. A preview that
 * reflowed to the pane would report an overflow where there is none, or miss
 * one -- which is worse than having no preview.
 */
const SlideStyles = css`
  /* At 100% a slide is scaled to fit and nothing spills sideways; zoomed past
     that it is wider than the pane, which is what the scrollbar is for. */
  overflow-x: auto;

  .slide-zoom-badge {
    position: fixed;
    transform: translateX(-100%);
    z-index: 5;
    padding: 4px 10px;
    border-radius: 999px;
    font-size: 13px;
    font-variant-numeric: tabular-nums;
    color: var(--panel-bg);
    background: var(--icon-color, #555);
    opacity: 0.85;
    pointer-events: none;
  }
  .slide-zoom-badge[hidden] {
    display: none;
  }

  /* The marker opening each slide is the cut itself; a rule across the top of
     every slide would only say so a second time. */
  hr.slide-break {
    display: none;
  }

  /* The fragment marker is a marker, not a rule, and it must cost nothing.

     Drawn in the flow -- as a dashed line with margins -- it pushed the two
     blocks it separates apart, so a slide with fragments was not laid out
     like the same slide without them, and the preview did not show what the
     projector would: measured at a 28px slide, 29 extra pixels between two
     paragraphs and 57 between two list items. Worse, it only appeared while
     editing, so the preview disagreed with the projection it is there to
     preview.

     So the marker takes no room at all. The rule is an empty box -- no
     height, no border, no margin -- and the number is painted out of flow in
     the slide's own left padding, where it cannot touch the text column. It
     numbers the reveals, which a line could not: the author sees in which
     order the blocks come up, and how many steps the slide takes.

     A list pays a second, separate cost: a marker between two items ends the
     list and opens another, and two lists carry their own margins where one
     carried none (hence the 57 pixels, not 29 -- the chunk is a flex column,
     where margins never collapse). Those two margins are dropped below, so a
     cut list reads as the single list it was written as. What a cut cannot
     restore is the numbering of an ordered list, which starts again at one:
     markdown's own answer is to write the next number after the break, and
     markdown-it turns it into the start attribute. */
  hr.fragment-break {
    /* The continuous preview hides it -- a fragment marker means nothing
       outside a deck -- so the deck has to ask for it back. */
    display: block;
    height: 0;
    border: 0;
    margin: 0;
    padding: 0;
    position: relative;
    overflow: visible;
    counter-increment: slide-fragment;
  }

  hr.fragment-break::before {
    content: counter(slide-fragment);
    position: absolute;
    /* Right of 100% is left of the text column, inside the slide's padding,
       so nothing is clipped by the chunk's overflow: hidden. */
    right: 100%;
    margin-right: 0.4em;
    font-size: 0.5em;
    top: -0.55em;
    min-width: 1.1em;
    height: 1.1em;
    line-height: 1.05em;
    box-sizing: border-box;
    border: 1px dashed var(--border);
    border-radius: 999px;
    text-align: center;
    font-variant-numeric: tabular-nums;
    color: var(--icon-color, #555);
    opacity: 0.7;
    pointer-events: none;
  }

  /* A quotation's rule, stopped where its text stops.
     Same cause as the two rules below, read from the other end: a slide is a
     flex column, so every top-level block is a flex item, and a flex item
     establishes a block formatting context. The last paragraph's bottom
     margin, which in the ordinary preview collapses out through the
     quotation's bottom edge, therefore stays inside it -- and the green rule
     ran a blank line past the words. Measured in Chromium at a 28px slide:
     39px of quotation in the preview, 67px on a slide, the 28px difference
     being exactly the paragraph's 1em.
     Only the quotation, because it is the one box here that draws an edge and
     carries no padding of its own to hide the surplus. */
  & blockquote > :last-child {
    margin-bottom: 0;
  }

  /* A cut list, given back the spacing of the single list it was written as.
     The selectors match whether or not the marker is displayed, so projecting
     changes nothing in the layout. */
  hr.fragment-break + :is(ul, ol) {
    margin-top: 0;
  }

  :is(ul, ol):has(+ hr.fragment-break) {
    margin-bottom: 0;
  }

  &.presenting hr.fragment-break {
    display: none;
  }

  /* A slide taken out of the deck by a hidden setting in its header. Hidden
     here only --
     the chunk is still in the document, in the ordinary preview and in every
     export that is not a deck. The deck's own navigation skips it too, since
     a slide that is merely invisible would still be one to walk past. */
  & > html-chunk[data-slide-hidden] {
    display: none;
  }

  /* Vertical space written as a slide-vspace comment. A block of no height
     carrying a margin: negative, it pulls what follows up; positive, it pushes
     it down. Inert everywhere but here -- MdStyles keeps it display:none --
     because it adjusts a slide, which is this stylesheet's business. */
  .myst-slide-vspace {
    display: block;
    height: 0;
  }

  /* What the nudge pulls up has to stay the thing under the pointer.
     A block of display maths carries position: relative on its .katex-html,
     and a positioned element paints above the in-flow ones that follow it
     whatever the document order says -- so a paragraph pulled into its box
     was painted over, and the citation in it stopped answering the hover.
     Measured on a formula with a fraction and a long arrow, counting the
     pixels of the citation's line that open its popup, out of seventeen:
     sixteen at -1em, ten from the seventh pixel down at -1.5em, two at -2em,
     none at -2.5em -- the trigger walking down the line as the nudge grows,
     which is what one sees. With the two declarations below, sixteen in
     every case. */
  .myst-slide-vspace + * {
    position: relative;
    z-index: 1;
  }

  & > html-chunk > :is(h1, h2, h3, h4, h5, h6):first-child,
  & > html-chunk > .slide-header + :is(h1, h2, h3, h4, h5, h6),
  & > html-chunk > hr.slide-break + :is(h1, h2, h3, h4, h5, h6),
  & > html-chunk > .slide-header + hr.slide-break + :is(h1, h2, h3, h4, h5, h6) {
    /* Four selectors for one title, because three things can stand before it
       and none of them is the title. A furnished deck inserts its slide
       header as the chunk's first child, so the heading stops being
       :first-child the moment the deck is set up. A slide cut by a marker
       keeps that marker: the chunk begins with the hr.slide-break that
       opened it, hidden by the rule above but a sibling all the same -- which
       is why titleTop did nothing on a deck cut by --- or +++, and only
       worked when the cut was at the heading itself. The header is inserted
       before the first child, so when both are there the header comes first.

       A titleTop setting pulls the slide's title up, or pushes it down.
       The fallback is the 1em MdStyles gives every heading -- not revert,
       which would hand the slide back to the browser's own 0.83em and move
       every deck written before this existed by a few pixels. */
    margin-top: var(--slide-title-top, 0em);
  }

  & > html-chunk {
    /* A column, so slides.verticalAlign can place the content in the box.
       Children keep their own widths, and margins no longer collapse between
       them -- which is why the spacing of a slide is a touch airier than the
       same text in the ordinary preview. */
    display: flex;
    flex-direction: column;
    justify-content: var(--slide-align, flex-start);
    position: relative;
    /* Each slide numbers its own reveals, from one. */
    counter-reset: slide-fragment;
    box-sizing: border-box;
    /* Never squeezed. In projection the pane is a flex row, and a flex item
       gives up its width before it overflows -- so on any window narrower
       than the slide, 1280 nominal pixels became the window's own width, the
       text reflowed, and the deck shown was not the deck rehearsed. The
       overflow test measured that squeezed box too, and reported slides as
       too full when they were not. A slide has one width; the scale is what
       makes it fit, and the only thing allowed to. */
    flex: none;
    /* iOS inflates the text of a block wider than the window, so that it can
       be read without zooming. A slide is exactly that block -- 1280 nominal
       pixels inside a tablet window, scaled down to fit -- and the inflation
       touches the type alone, not the figures, the boxes or the margins. The
       deck came out with a layout that was not the one rehearsed: not a zoom,
       a different slide. The slide box carries its own scale, so there is
       nothing here for the autosizer to improve. */
    -webkit-text-size-adjust: 100%;
    text-size-adjust: 100%;
    width: var(--slide-w, 1280px);
    height: var(--slide-h, 720px);
    /* Four longhands rather than one shorthand, deliberately. This rule used
       to read the padding from a shorthand and then override its top side to
       add slideTop. That combination cannot be serialized: a shorthand whose
       value is a var() holds no readable value until the variable resolves,
       and once a longhand overrides one of its sides the four sides no longer
       come from one declaration, so the browser writes them out separately
       and the pending ones come out empty. The HTML export rebuilds its
       stylesheet by reading every rule back out of the CSSOM, so the exported
       deck shipped padding-right, -bottom and -left with no value at all and
       slides touched three edges of the screen. The deck now publishes the
       four sides as four custom properties, read from the one probe that
       validates the author's value.

       slideTop, the air at the top of a slide, is added to the top side
       rather than taken off a margin: a slide does not always start with a
       heading, and a title, a list and a figure do not share a top margin to
       override. The padding is also what the overflow test reads, so a slide
       pulled up reports what it really is. An earlier attempt put a spacer on
       the chunk's ::before, which was wrong twice over: the overflow band
       already owns ::before and the slide number owns ::after. */
    padding-top: calc(var(--slide-pad-top, 48px) + var(--slide-top, 0px));
    padding-right: var(--slide-pad-right, 56px);
    padding-bottom: var(--slide-pad-bottom, 48px);
    padding-left: var(--slide-pad-left, 56px);
    overflow: hidden;
    /* Headings, lists, maths and code are all sized in em, so this one
       declaration sets the scale of the whole slide. 16px is a document; a
       slide is read from the back of a room. slides.fontSize sets it. */
    font-size: var(--slide-font, 28px);
    background: var(--slide-bg, var(--panel-bg));
    border: 1px solid var(--border);
    border-radius: 8px;
    box-shadow: 0 2px 10px var(--box-shadow);
    transform: scale(var(--slide-scale, 1));
    transform-origin: top left;
    /* scale() does not change the space a box takes, so the surplus is taken
       back here: the box occupies its full height in the layout and only its
       scaled height on screen. */
    margin-bottom: calc(var(--slide-h, 720px) * (var(--slide-scale, 1) - 1) + 24px);
  }

  /* While the overflow is being measured: see slidesView.js. */
  &.measuring-slides > html-chunk {
    justify-content: flex-start;
  }
  /* overflow for source code-cells */
  & > html-chunk .pyodide-editor .cm-editor {
    max-height: var(--slide-code-max, calc(var(--slide-h, 720px) * 0.45));
  }
  /* Unless the reader has resized the box by hand: the inline height a drag
     writes says what is wanted here, and the cap would fight it. Spelled out
     in this sheet rather than left to the cells stylesheet, because the rule
     above is more specific than anything that sheet can say. */
  & > html-chunk .pyodide-editor[style*="height"] .cm-editor {
    max-height: none;
    height: 100%;
  }

  /* The header and the footer, which are real elements put there by the
     slide view: both pseudo-elements of a slide are already spoken for, and
     the content property carries one string, so a footer with text at left and
     a page number at the right cannot be written that way at all.

     They take part in the column, so they reserve their own space and the
     overflow check counts them -- which is what one wants: a slide that no
     longer fits once it has a footer does not fit. */
  & > html-chunk > .slide-header,
  & > html-chunk > .slide-footer {
    flex: none;
    font-size: 0.6em;
    line-height: 1.3;
    opacity: 0.7;
  }
  /* How far through the deck one is, drawn as the furniture's own background
     filled to the share already shown. A bar of its own was the alternative;
     this one costs no height, which on a slide is the scarcest thing there
     is. The footer carries it, or the header when there is no footer -- the
     line at the bottom is where an audience looks for this, and a deck with
     only a header should not be left without it. A hard stop rather than a
     gradient: what is wanted is a reading, not a fade. The deck's own
     headerStyle or footerStyle is written inline and so still wins, which is
     the right way round. */
  &[data-slide-progress] > html-chunk > .slide-footer,
  &[data-slide-progress] > html-chunk:not(:has(> .slide-footer)) > .slide-header {
    background-image: linear-gradient(
      to right,
      var(--slide-progress-color, rgba(47, 111, 208, 0.35)) calc(var(--slide-progress, 0) * 100%),
      var(--slide-progress-track, transparent) 0
    );
  }
  /* Three columns rather than two ends, which is what lets the left-hand part
     be centred *on the slide* and not merely in the space the template leaves
     it. The outer columns are equal, so the middle one is the middle. */
  & > html-chunk > .slide-header,
  & > html-chunk > .slide-footer {
    display: grid;
    grid-template-columns: 1fr auto 1fr;
    align-items: baseline;
    column-gap: 1em;
  }
  & > html-chunk > .slide-header > .slide-line-left,
  & > html-chunk > .slide-footer > .slide-line-left {
    grid-column: 1;
    justify-self: start;
  }
  & > html-chunk > .slide-header > .slide-line-middle,
  & > html-chunk > .slide-footer > .slide-line-middle {
    grid-column: 2;
    justify-self: center;
  }
  & > html-chunk > .slide-header > .slide-line-right,
  & > html-chunk > .slide-footer > .slide-line-right {
    grid-column: 3;
    justify-self: end;
    font-variant-numeric: tabular-nums;
  }

  & > html-chunk > .slide-header {
    /* padding above the rule, margin below it. */
    padding-bottom: 0.4em;
    margin-bottom: var(--slide-header-push, 0.7em);
  }
  & > html-chunk > .slide-footer {
    /* Pinned to the foot whatever the content above it does. The auto margin
       does that while there is room; the pull below does it when there is
       none.

       A slide is a frame, and its footer belongs to the frame rather than to
       the text: a slide too full used to push the footer out of the box and
       the page number went with it -- the one thing on the slide that must
       never be lost, since it is what the audience and the speaker count by.

       The translation comes from slidesView, which measures on the footer
       itself how far its bottom sits past the bottom of the content and
       pulls it back by that much, laying it on the edge. The element stays
       in the flow, so its height still counts towards the overflow and the
       warning still fires; only the painting moves. The property is carried
       by the slide rather than by the footer, since the furniture rewrites
       the footer's style attribute on every clock tick.

       Written as a transform rather than as sticky positioning, which was the
       obvious answer and the wrong one: the chunk is both the scroll
       container and the element carrying the scale, and sticky inside a
       transformed scroller is not read the same way by every engine -- in
       WebKit the footer landed at half the slide's height, which is the
       scale, while Chromium placed it correctly. A transform of our own
       number depends on no such reading.

       Its own background, so that the text it now covers does not read
       through it -- the same the chunk paints, including a slide that sets
       one for itself. As a colour and not as the shorthand: the progress bar
       above is a background-image on this very element, and the shorthand
       would have reset it to none. */
    margin-top: auto;
    padding-top: 0.4em;
    transform: translateY(calc(-1 * var(--slide-footer-pull, 0px)));
    background-color: var(--slide-bg, var(--panel-bg));
  }

  /* Pulled over the text, the footer has to be read against it. The
     furniture is drawn at 0.7 so as not to compete with the slide; on a
     slide that does not fit, the number is the thing that must still be
     legible, and its background only masks what is behind it at the opacity
     the whole element carries. So the fade is dropped exactly there. */
  & > html-chunk[data-slide-overflow] > .slide-footer {
    opacity: 1;
  }

  /* The last block of a slide has nobody to separate itself from: the footer
     brings its own gap, in the padding above its rule. Its bottom margin was
     added on top of that, which made the space above the footer depend on
     what the slide happened to end with -- a paragraph, a list, a grid, each
     with its own -- and, on a full slide, pushed the footer out of the box
     for a gap no one asked for. Measured on a 23pt deck: a grid ending at
     684px of a 722px content box, a 32px footer, and 30.66px of that margin
     between them, which is a three-pixel overflow caused by a thirty-pixel
     margin. Margins do not collapse in a flex column, so this has to be said
     rather than assumed. */
  & > html-chunk > *:has(+ .slide-footer) {
    margin-bottom: 0;
  }

  /* The badge in the corner steps aside when the footer carries the number. */
  & > html-chunk[data-footer-page]::after {
    content: none;
  }

  /* Code cells, which cannot follow the prose on their own.
     Their stylesheet is written in rem -- rooted at the document, not at the
     slide -- so raising slides.fontSize left every cell exactly as small as
     it is in an ordinary preview, code and furniture alike. The variable the
     cell sizes itself from is redefined here, and the pieces that carry their
     own rem value are re-expressed in em so that they follow it. */
  & > html-chunk .pyodide-wrapper {
    --pyodide-cell-font-size: var(--slide-code-font, 18px);
  }
  /* The glyph buttons keep their own em sizing, set against the cell's font
     in pyodide-cells.css; listing .pyodide-btn here would flatten them back
     to the size of a word. */
  & > html-chunk .pyodide-param,
  & > html-chunk .pyodide-param-value,
  & > html-chunk .mw-label,
  & > html-chunk .mw-input,
  & > html-chunk .mw-select,
  & > html-chunk .mw-checkbox,
  & > html-chunk .mw-btn {
    font-size: 0.8em;
  }
  & > html-chunk .pyodide-status-text {
    font-size: 0.78em;
  }
  & > html-chunk .pyodide-lang-badge {
    font-size: 0.72em;
  }
  & > html-chunk .pyodide-timing,
  & > html-chunk .pyodide-ran-at,
  & > html-chunk .pyodide-space-tag {
    font-size: 0.68em;
  }
  & > html-chunk .mw-html,
  & > html-chunk .mw-htmlmath,
  & > html-chunk .mw-markdown {
    font-size: 0.9em;
  }

  & > html-chunk::after {
    content: attr(data-slide-index) " / " attr(data-slide-total);
    position: absolute;
    right: 20px;
    bottom: 14px;
    font-size: 18px;
    opacity: 0.35;
    pointer-events: none;
  }

  /* First child of the pane, and sticky: it rides along at the top right
     while the slides scroll under it. Appended last -- the obvious thing --
     it landed below every slide, at the far end of the scroll, which is to
     say nowhere. */
  .slide-present-btn {
    position: sticky;
    top: 0;
    z-index: 4;
    display: block;
    margin: 0 2px 10px auto;
    width: 32px;
    height: 32px;
    border: 1px solid var(--border);
    border-radius: 50%;
    background: var(--button-bg);
    color: inherit;
    font-size: 13px;
    line-height: 1;
    cursor: pointer;
    opacity: 0.55;
  }
  .slide-present-btn:hover {
    opacity: 1;
  }

  /* -- Projecting ---------------------------------------------------------
     One slide, centred, as large as the display allows. The pane covers the
     window on its own, so a browser that refuses the fullscreen request still
     projects properly instead of doing nothing. */
  &.presenting {
    position: fixed;
    inset: 0;
    z-index: 50;
    display: flex;
    align-items: center;
    justify-content: center;
    padding: 0;
    overflow: hidden;
    border: 0;
    border-radius: 0;
    box-shadow: none;
    background: var(--panel-bg);
  }

  &.presenting > html-chunk {
    display: none;
    margin: 0;
    transform-origin: center center;
    border: 0;
    border-radius: 0;
    box-shadow: none;
    /* Nothing to select while projecting. A pen drawn across a paragraph is
       read by iOS as a text selection: a word highlights, the copy and look
       up menu opens over the slide, and the gesture recognizer that decided
       all that was holding the pointer events the stroke needed. The laser
       has the same quarrel with a trackpad drag; here the cure is to say
       plainly that a slide under projection is a picture, not a text to
       select. */
    -webkit-user-select: none;
    user-select: none;
    -webkit-touch-callout: none;
  }
  /* And no gesture of the browser's own on a slide being written on: a double
     tap would zoom, which on a deck means two slides in a row doing something
     unintended. The panorama is left out of this -- there, a touch that starts
     on a thumbnail has to be able to scroll the deck. */
  &.presenting:not(.panorama),
  &.presenting:not(.panorama) > html-chunk {
    touch-action: none;
  }
  /* The panel slides.inkDebug asks for. Selectable and scrollable, unlike
     everything else under projection: its whole purpose is to be copied out
     of a tablet that has no console. */
  &.presenting > .ink-probe {
    position: fixed;
    left: 8px;
    top: 8px;
    z-index: 2147482500;
    max-width: min(94vw, 760px);
    max-height: 46vh;
    overflow: auto;
    padding: 6px 9px;
    border-radius: 8px;
    background: rgba(0, 0, 0, 0.84);
    color: #fff;
    font:
      11px/1.35 ui-monospace,
      Menlo,
      monospace;
    white-space: pre-wrap;
    -webkit-user-select: text;
    user-select: text;
    -webkit-touch-callout: default;
    touch-action: auto;
  }
  &.presenting > .ink-probe .ink-probe-log {
    margin: 6px 0 0;
    font: inherit;
    white-space: pre-wrap;
  }
  &.presenting > .ink-probe .ink-probe-bar {
    display: flex;
    gap: 6px;
    margin-top: 6px;
  }
  &.presenting > .ink-probe button {
    font: inherit;
    padding: 4px 10px;
    border-radius: 6px;
    border: 1px solid rgba(255, 255, 255, 0.35);
    background: rgba(255, 255, 255, 0.12);
    color: #fff;
  }

  /* The button that turns writing on, for a screen with no keyboard. An
     Apple Pencil needs none of this -- it announces itself as a pen and
     writes -- but every other stylus is a touch, which the deck reads as
     navigation. Low and to the left, away from the corner that ends a talk
     and from the band that opens the panorama. */
  &.presenting > .slide-pen-btn {
    position: fixed;
    left: 14px;
    bottom: 14px;
    z-index: 2147482400;
    display: block;
    width: 46px;
    height: 46px;
    padding: 0;
    border: 1px solid rgba(127, 127, 127, 0.55);
    border-radius: 50%;
    background: rgba(0, 0, 0, 0.35);
    color: #fff;
    font-size: 20px;
    line-height: 1;
    opacity: 0.45;
    touch-action: manipulation;
  }
  &.presenting > .slide-pen-btn[data-on] {
    background: #e03131;
    border-color: #e03131;
    opacity: 1;
  }
  &.presenting > .slide-pen-btn[data-open] {
    opacity: 1;
  }
  /* The palette, unfolded upwards from the button: colours, weights, and the
     two actions a tablet has no keys for. */
  &.presenting > .slide-pen-palette {
    position: fixed;
    left: 14px;
    bottom: 68px;
    z-index: 2147482400;
    display: flex;
    flex-direction: column;
    gap: 8px;
    padding: 10px;
    border-radius: 12px;
    background: rgba(0, 0, 0, 0.72);
    backdrop-filter: blur(6px);
  }
  &.presenting > .slide-pen-palette .slide-pen-row {
    display: flex;
    gap: 8px;
    align-items: center;
  }
  &.presenting > .slide-pen-palette button {
    padding: 0;
    border: 1px solid rgba(255, 255, 255, 0.35);
    background: rgba(255, 255, 255, 0.1);
    color: #fff;
    touch-action: manipulation;
  }
  &.presenting > .slide-pen-palette .slide-pen-swatch {
    width: 34px;
    height: 34px;
    border-radius: 50%;
  }
  &.presenting > .slide-pen-palette .slide-pen-width {
    display: flex;
    align-items: center;
    justify-content: center;
    width: 46px;
    height: 30px;
    border-radius: 8px;
  }
  &.presenting > .slide-pen-palette .slide-pen-width span {
    display: block;
    width: 28px;
    border-radius: 999px;
  }
  &.presenting > .slide-pen-palette .slide-pen-act {
    width: 46px;
    height: 30px;
    border-radius: 8px;
    font-size: 15px;
    line-height: 1;
  }
  /* What is in force, said with a ring rather than a word. */
  &.presenting > .slide-pen-palette button[data-on] {
    outline: 2px solid #fff;
    outline-offset: 2px;
  }

  /* Lines to write between, on a slide that asked for them.

     Drawn by the stylesheet rather than written into the document: nothing
     enters the file but the "% ruled:" comment, which mystmd drops from
     every output, so the page, the site and the PDF stay as they were. The
     spacing is a share of the writing area rather than a measurement, so
     twelve lines are twelve lines on a laptop and on a projector alike, and
     the rule's own thickness rides the slide's scale like the text does.
     Under everything: the guide is for the hand, not for the reader. */
  & > html-chunk[data-slide-ruled]::before {
    content: "";
    position: absolute;
    inset: var(--slide-pad-top, 48px) var(--slide-pad-right, 56px) var(--slide-pad-bottom, 48px) var(--slide-pad-left, 56px);
    z-index: 0;
    pointer-events: none;
    background: repeating-linear-gradient(
      to bottom,
      transparent 0,
      transparent calc(100% / var(--slide-rules, 20) - 1px),
      var(--slide-rule-color, rgba(0, 0, 0, 0.16)) calc(100% / var(--slide-rules, 20) - 1px),
      var(--slide-rule-color, rgba(0, 0, 0, 0.16)) calc(100% / var(--slide-rules, 20))
    );
    /* A browser drops background graphics when printing unless told; these
       are the page's content here, not its decoration. */
    -webkit-print-color-adjust: exact;
    print-color-adjust: exact;
  }

  /* What the rectangle holds, said around the strokes rather than on them:
     a halo leaves the ink the colour it was drawn in, and a hand that has
     just picked out three words needs to see which three, not a recolouring
     of them. */
  &.presenting html-chunk svg.slide-ink g.slide-stroke[data-selected] {
    filter: drop-shadow(0 0 3px rgba(25, 113, 208, 0.9));
  }

  /* The little menu a selection puts up: what one does with what was just
     caught, where one is already looking. Two words, no icons -- these are
     the only actions in this view that are not obvious as a shape. */
  &.presenting > .slide-pick-menu {
    position: absolute;
    z-index: 7;
    display: flex;
    gap: 6px;
    padding: 6px;
    border-radius: 10px;
    background: rgba(0, 0, 0, 0.72);
    box-shadow: 0 4px 16px rgba(0, 0, 0, 0.35);
  }
  &.presenting > .slide-pick-menu button {
    min-width: 62px;
    height: 30px;
    padding: 0 10px;
    border-radius: 8px;
    border: 1px solid rgba(255, 255, 255, 0.25);
    background: rgba(255, 255, 255, 0.08);
    color: #fff;
    font-size: 13px;
    line-height: 1;
    cursor: pointer;
  }
  &.presenting > .slide-pick-menu button:hover {
    background: rgba(255, 255, 255, 0.18);
  }
  &.presenting.panorama > .slide-pick-menu {
    display: none;
  }

  /* Nothing to write on in the panorama. */
  &.presenting.panorama > .slide-pen-btn,
  &.presenting.panorama > .slide-pen-palette {
    display: none;
  }

  /* The panorama: the whole deck at once, to jump by sight rather than by
     counting. A grid of fixed tracks, each the size of a reduced slide, with
     the slide itself scaled into it from its top-left corner. A scaled box
     still takes its full size in the layout, which is why the tracks are
     given that size explicitly instead of being left to the items -- and why
     the view scrolls the cursor into sight by arithmetic rather than by
     asking the element where it is.

     A thumbnail is the slide, not a picture of it: the same element, the same
     stylesheet, the same figures and cell outputs. Which also means a cell
     goes on running while one looks for the next slide, as it should. */
  &.presenting.panorama {
    display: grid;
    grid-template-columns: repeat(var(--pano-cols, 4), calc(var(--slide-w, 1280px) * var(--pano-scale, 0.2)));
    grid-auto-rows: calc(var(--slide-h, 720px) * var(--pano-scale, 0.2));
    gap: var(--pano-gap, 16px);
    align-content: start;
    justify-content: center;
    /* Each slide sits at the top-left of its cell, which is where the scale
       above takes its origin. Without this, the centring the presentation
       mode sets would centre the unscaled box -- 720 pixels of it in a
       180-pixel row -- and every thumbnail would be drawn a few hundred
       pixels above its own cell. */
    align-items: start;
    justify-items: start;
    padding: var(--pano-gap, 16px);
    overflow: auto;
  }
  &.presenting.panorama > html-chunk {
    display: flex;
    transform: scale(var(--pano-scale, 0.2));
    transform-origin: top left;
    /* The entrance belongs to a slide one has moved to, not to twenty drawn
       side by side. */
    animation: none !important;
    box-shadow: 0 1px 6px var(--box-shadow);
  }
  /* Divided by the scale, so the ring is the same thickness whatever the
     thumbnails are: it is drawn on the slide and shrinks with it. */
  &.presenting.panorama > html-chunk[data-pano-cursor] {
    outline: calc(3px / var(--pano-scale, 0.2)) solid var(--slide-progress-color, #2f6fd0);
    outline-offset: calc(2px / var(--pano-scale, 0.2));
  }
  /* The zoom badge is positioned against the window and would otherwise take
     a cell of the grid for itself. */
  &.presenting.panorama > .slide-zoom-badge {
    display: none;
  }

  &.presenting > html-chunk[data-slide-current] {
    display: flex;
    animation-duration: var(--slide-anim-time, 450ms);
    animation-timing-function: cubic-bezier(0.2, 0.7, 0.3, 1);
    /* backwards, not both: forwards would freeze the final frame's computed
       transform, and that transform contains the scale -- so resizing the
       window mid-deck would leave the slide at the size it had when it
       arrived. */
    animation-fill-mode: backwards;
  }

  /* The transitions, and there are deliberately few. A transition says "that
     was a slide, here is another"; anything longer is a thing the room
     watches instead of listening to you.

     Each keyframe carries the scale, because the slide is already scaled by a
     transform and an animation on transform replaces it rather than adding to
     it. Written as a variable, so the entrance is correct at any pane size. */
  @keyframes myst-slide-fade {
    from {
      opacity: 0;
    }
  }
  @keyframes myst-slide-from-right {
    from {
      opacity: 0.3;
      transform: translateX(7%) scale(var(--slide-scale, 1));
    }
  }
  @keyframes myst-slide-from-left {
    from {
      opacity: 0.3;
      transform: translateX(-7%) scale(var(--slide-scale, 1));
    }
  }
  @keyframes myst-slide-from-below {
    from {
      opacity: 0.3;
      transform: translateY(7%) scale(var(--slide-scale, 1));
    }
  }
  @keyframes myst-slide-from-above {
    from {
      opacity: 0.3;
      transform: translateY(-7%) scale(var(--slide-scale, 1));
    }
  }
  @keyframes myst-slide-zoom {
    from {
      opacity: 0.3;
      transform: scale(calc(var(--slide-scale, 1) * 0.94));
    }
  }

  &[data-slide-transition="fade"].presenting > html-chunk[data-slide-current] {
    animation-name: myst-slide-fade;
  }
  &[data-slide-transition="zoom"].presenting > html-chunk[data-slide-current] {
    animation-name: myst-slide-zoom;
  }
  &[data-slide-transition="slide"][data-slide-dir="next"].presenting > html-chunk[data-slide-current] {
    animation-name: myst-slide-from-right;
  }
  &[data-slide-transition="slide"][data-slide-dir="prev"].presenting > html-chunk[data-slide-current] {
    animation-name: myst-slide-from-left;
  }
  &[data-slide-transition="slideUp"][data-slide-dir="next"].presenting > html-chunk[data-slide-current] {
    animation-name: myst-slide-from-below;
  }
  &[data-slide-transition="slideUp"][data-slide-dir="prev"].presenting > html-chunk[data-slide-current] {
    animation-name: myst-slide-from-above;
  }

  /* A slide redrawn in place is not a slide one has moved to. Running a cell
     clears the {eval} cache, which re-renders the document, so the current
     slide becomes a brand-new element and its entrance played again -- a
     transition of the slide onto itself, under the eyes of an audience. The
     view marks such a pass, and the animation is skipped for it; moving to
     another slide is unaffected, which is the only time a transition means
     anything. */
  /* The important keyword on purpose, and in both rules below. The transitions above
     each carry two or three attributes on the preview itself, so any plain
     rule meant to overrule them loses on specificity -- which is why the
     reduced-motion rule below, written before this one, never suppressed
     anything either. What these two say outranks what a deck declares, and
     saying so with a keyword is clearer than racing the selectors. */
  &.presenting > html-chunk[data-slide-current][data-slide-still] {
    animation-name: none !important;
  }

  /* Someone who asked their system for less movement gets none, whatever the
     deck declares. */
  @media (prefers-reduced-motion: reduce) {
    &.presenting > html-chunk[data-slide-current] {
      animation-name: none !important;
    }
  }
  &.presenting .slide-present-btn {
    display: none;
  }

  /* The overflow warning is for the author, not for the room. It is the
     editing view's job to say, beforehand, which slides do not fit; once the
     deck is being projected the audience is looking at the slide and the
     warning would only be a red band across it -- and there is nothing to be
     done about it at that point anyway. The border goes with it, for the same
     reason. This also covers the exported deck and its printout, which carry
     the same class. */
  &.presenting > html-chunk[data-slide-overflow] {
    border: 0;
  }
  &.presenting > html-chunk[data-slide-overflow]::before {
    display: none;
  }

  /* Cumulative reveal, without moving or removing anything: what lies past
     the last break passed is made *invisible*, so the slide does not reflow
     under the audience as a list is uncovered. One rule per level; twelve
     fragments on a single slide is already more than anyone should write. */
  & > html-chunk[data-fragment="0"] hr.fragment-break ~ *:not(.slide-header):not(.slide-footer) {
    visibility: hidden;
  }
  & > html-chunk[data-fragment="1"] hr.fragment-break ~ hr.fragment-break ~ *:not(.slide-header):not(.slide-footer) {
    visibility: hidden;
  }
  & > html-chunk[data-fragment="2"] hr.fragment-break ~ hr.fragment-break ~ hr.fragment-break ~ *:not(.slide-header):not(.slide-footer) {
    visibility: hidden;
  }
  &
    > html-chunk[data-fragment="3"]
    hr.fragment-break
    ~ hr.fragment-break
    ~ hr.fragment-break
    ~ hr.fragment-break
    ~ *:not(.slide-header):not(.slide-footer) {
    visibility: hidden;
  }
  &
    > html-chunk[data-fragment="4"]
    hr.fragment-break
    ~ hr.fragment-break
    ~ hr.fragment-break
    ~ hr.fragment-break
    ~ hr.fragment-break
    ~ *:not(.slide-header):not(.slide-footer) {
    visibility: hidden;
  }
  &
    > html-chunk[data-fragment="5"]
    hr.fragment-break
    ~ hr.fragment-break
    ~ hr.fragment-break
    ~ hr.fragment-break
    ~ hr.fragment-break
    ~ hr.fragment-break
    ~ *:not(.slide-header):not(.slide-footer) {
    visibility: hidden;
  }
  &
    > html-chunk[data-fragment="6"]
    hr.fragment-break
    ~ hr.fragment-break
    ~ hr.fragment-break
    ~ hr.fragment-break
    ~ hr.fragment-break
    ~ hr.fragment-break
    ~ hr.fragment-break
    ~ *:not(.slide-header):not(.slide-footer) {
    visibility: hidden;
  }
  &
    > html-chunk[data-fragment="7"]
    hr.fragment-break
    ~ hr.fragment-break
    ~ hr.fragment-break
    ~ hr.fragment-break
    ~ hr.fragment-break
    ~ hr.fragment-break
    ~ hr.fragment-break
    ~ hr.fragment-break
    ~ *:not(.slide-header):not(.slide-footer) {
    visibility: hidden;
  }
  &
    > html-chunk[data-fragment="8"]
    hr.fragment-break
    ~ hr.fragment-break
    ~ hr.fragment-break
    ~ hr.fragment-break
    ~ hr.fragment-break
    ~ hr.fragment-break
    ~ hr.fragment-break
    ~ hr.fragment-break
    ~ hr.fragment-break
    ~ *:not(.slide-header):not(.slide-footer) {
    visibility: hidden;
  }
  &
    > html-chunk[data-fragment="9"]
    hr.fragment-break
    ~ hr.fragment-break
    ~ hr.fragment-break
    ~ hr.fragment-break
    ~ hr.fragment-break
    ~ hr.fragment-break
    ~ hr.fragment-break
    ~ hr.fragment-break
    ~ hr.fragment-break
    ~ hr.fragment-break
    ~ *:not(.slide-header):not(.slide-footer) {
    visibility: hidden;
  }
  &
    > html-chunk[data-fragment="10"]
    hr.fragment-break
    ~ hr.fragment-break
    ~ hr.fragment-break
    ~ hr.fragment-break
    ~ hr.fragment-break
    ~ hr.fragment-break
    ~ hr.fragment-break
    ~ hr.fragment-break
    ~ hr.fragment-break
    ~ hr.fragment-break
    ~ hr.fragment-break
    ~ *:not(.slide-header):not(.slide-footer) {
    visibility: hidden;
  }
  &
    > html-chunk[data-fragment="11"]
    hr.fragment-break
    ~ hr.fragment-break
    ~ hr.fragment-break
    ~ hr.fragment-break
    ~ hr.fragment-break
    ~ hr.fragment-break
    ~ hr.fragment-break
    ~ hr.fragment-break
    ~ hr.fragment-break
    ~ hr.fragment-break
    ~ hr.fragment-break
    ~ hr.fragment-break
    ~ *:not(.slide-header):not(.slide-footer) {
    visibility: hidden;
  }

  /* The question the author actually has. A slide is a fixed box and a
     document does not know it is one: this is what says, before the lecture
     rather than during it, which slides do not fit. */
  & > html-chunk[data-slide-overflow] {
    border-color: #c4463a;
  }
  & > html-chunk[data-slide-overflow]::before {
    content: "overflows";
    position: absolute;
    left: 0;
    right: 0;
    bottom: 0;
    padding: 4px 20px;
    font-size: 16px;
    letter-spacing: 0.04em;
    text-transform: uppercase;
    color: #fff;
    background: rgba(196, 70, 58, 0.92);
    text-align: right;
    pointer-events: none;
  }
`;

const Preview = styled.div`
  background-color: var(--panel-bg);
  padding: 20px;
  /* Room to scroll past the end, as a code editor gives.
     The last block of a document could otherwise never be brought anywhere
     but the bottom of the pane: a cell ending the document had its figure cut
     off, and the only remedy was to type blank lines under it. */
  padding-bottom: 40vh;
  box-sizing: border-box;
  height: 100%;
  border: 1px solid var(--border);
  box-shadow: inset 0px 0px 4px var(--box-shadow);
  border-radius: var(--border-radius);
  vertical-align: top;
  word-wrap: break-word;
  position: relative;
  overflow-y: auto;
  overscroll-behavior: contain;
  scrollbar-width: thin;

  ${MdStyles}

  ${(props) => props.mode === "Slides" && SlideStyles}

  @media print {
    & {
      display: block !important;
      border: 0px !important;
      box-shadow: none !important;
      border-radius: 0px !important;
      word-break: unset !important;
      /* The scroll-past-end room is for scrolling, not for paper. */
      padding-bottom: 20px !important;
    }

    /* On paper everything is there at once. A reveal that survived into the
       printed copy would hand out slides carrying their first third only --
       and it is the kind of omission one discovers after distributing the
       file. */
    html-chunk[data-fragment] hr.fragment-break ~ * {
      visibility: visible !important;
    }

    /* Note: printing a deck is NOT done from here. A stylesheet inside a
       shadow root cannot select anything outside it, so a rule hung on a
       class put on <html> matches nothing -- and printing then falls back to
       the screen layout, which clips the output to one screenful. The deck is
       printed from a copy placed in the page's own document; see
       utils/local_utils/mystExport.js. */

    /* Controls are for the screen. */
    .slide-present-btn,
    .slide-zoom-badge {
      display: none !important;
    }

    p {
      break-inside: avoid !important;
      text-align: justify !important;
      text-justify: inter-word !important;
    }

    a::after {
      content: "(" attr(href) ")" !important;
    }
  }
`;

export const PreviewFocusHighlight = styled.div`
  position: absolute;
  width: 5px;
  background-color: var(--accent);
`;

export default Preview;
