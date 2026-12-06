const SECTION_LABEL_RE = /^\(([a-zA-Z][\w:-]*)\)=\s*$/;

/** Position ligne (1-based) → offset caractère, début de cette ligne. */
function lineStartOffset(fullText, lineNumber) {
  const lines = fullText.split("\n");
  let offset = 0;
  for (let i = 0; i < lineNumber - 1; i++) {
    offset += lines[i].length + 1; // +1 pour le \n
  }
  return offset;
}

/** Calcule les bornes [from, to) d'un sous-arbre de heading dans le texte source. */
export function computeSectionRange(node, allHeadingsFlat, fullText) {
  const lines = fullText.split("\n");

  // Ligne de départ : recule d'un cran si un label (mon-label)= précède immédiatement.
  //let startLine = node._flatIndexLine; // ligne 1-based du heading lui-même
  let startLine = fullText.slice(0, node.pos).split("\n").length; // Chat
  const prevLine = lines[startLine - 2]; // ligne juste au-dessus (0-based)
  if (prevLine && SECTION_LABEL_RE.test(prevLine)) {
    startLine -= 1;
  }

  // Ligne de fin : juste avant le prochain heading de niveau <= node.level, n'importe où après.
  let endLine = lines.length; // par défaut, fin du document
  // const nodeIdx = allHeadingsFlat.findIndex((h) => h === node);
  const nodeIdx = allHeadingsFlat.findIndex(h => h.pos === node.pos); // Chat
  if (nodeIdx === -1) {
  throw new Error(
    `Heading not found in tree (pos=${node.pos})`
  );
}
  for (let i = nodeIdx + 1; i < allHeadingsFlat.length; i++) {
    if (allHeadingsFlat[i].level <= node.level) {
      endLine = allHeadingsFlat[i]._flatIndexLine - 1;
      // Recule aussi si CE heading suivant a lui-même un label sur la ligne précédente
      // (sinon on couperait son label en le laissant dans le bloc précédent).
      const nextPrevLine = lines[allHeadingsFlat[i]._flatIndexLine - 2];
      if (nextPrevLine && SECTION_LABEL_RE.test(nextPrevLine)) {
        endLine -= 1;
      }
      break;
    }
  }

  const from = lineStartOffset(fullText, startLine);
  const to = endLine >= lines.length ? fullText.length : lineStartOffset(fullText, endLine + 1);
  return { from, to, startLine, endLine };
}

/** Aplatit l'arbre headings.value en liste, avec la ligne 1-based de chaque nœud. */
export function flattenHeadingsWithLines(nodes, fullText, out = []) {
  for (const node of nodes) {
    const line = fullText.slice(0, node.pos).split("\n").length;
    node._flatIndexLine = line; // annotation temporaire, réutilisée par computeSectionRange
    out.push(node);
    flattenHeadingsWithLines(node.children, fullText, out);
  }
  return out;
}


/** The deepest heading level inside a subtree, the node itself included. */
function deepestLevel(node) {
  let deepest = node.level;
  for (const child of node.children ?? []) deepest = Math.max(deepest, deepestLevel(child));
  return deepest;
}

/** Whether `node` is `ancestor` itself or sits anywhere under it. */
export function isWithin(node, ancestor) {
  if (node === ancestor || node.pos === ancestor.pos) return true;
  for (const child of ancestor.children ?? []) if (isWithin(node, child)) return true;
  return false;
}

/**
 * What a drop means, as one answer both the indicator and the move can read.
 *
 * Two shapes, and the rule that tells them apart is the one a reader can say
 * out loud: dropping *after* a heading that stands above the dragged one is
 * entering its section; anywhere else is becoming the target's sibling.
 *
 *   - "sibling": the block takes the target's level, before or after its
 *     whole subtree. A subsection dropped beside a section becomes a section.
 *   - "into": the block takes the target's level plus one, and lands after
 *     whatever prose the target holds in its own name -- that is, before its
 *     first subsection, or at the end of the section when it has none. Not
 *     straight under the heading line: a paragraph written for the section
 *     would then find itself under the arriving subsection, which no one
 *     asked for.
 *
 * `ok` is false for a move that cannot be written: into its own subtree, or
 * one that would push a heading past h6. The caller refuses the drop with it
 * rather than discovering the problem once the text is rewritten.
 */
export function resolveDrop(dragged, target, position) {
  const into = position === "after" && target.level < dragged.level;
  const newLevel = into ? target.level + 1 : target.level;
  const delta = newLevel - dragged.level;
  const ok = !isWithin(target, dragged) && newLevel >= 1 && deepestLevel(dragged) + delta <= 6;
  return { mode: into ? "into" : "sibling", newLevel, delta, ok };
}

/**
 * The dragged block with every heading in it shifted by `delta` levels.
 *
 * The lines to touch are the ones markdown-it already found, not what a
 * regular expression would guess: a `# comment` inside a fenced cell is not a
 * heading, and rewriting it would break the code it belongs to. Null when a
 * heading of the block is not written with hashes -- a setext title, say --
 * since there is no honest way to shift it in place.
 */
function shiftHeadingLevels(block, delta, headingsInBlock, blockStartLine) {
  if (delta === 0) return block;
  const lines = block.split("\n");
  for (const h of headingsInBlock) {
    const i = h._flatIndexLine - blockStartLine;
    if (i < 0 || i >= lines.length) return null;
    const m = /^(#{1,6})([ \t].*)$/.exec(lines[i]);
    if (!m || m[1].length !== h.level) return null;
    const level = h.level + delta;
    if (level < 1 || level > 6) return null;
    lines[i] = "#".repeat(level) + m[2];
  }
  return lines.join("\n");
}

/**
 * Moves the `draggedNode` subtree to where the drop asks for it.
 *
 * Anywhere in the document, not only among its siblings: the levels of the
 * moved block follow the place it lands in, so a subsection dragged beside a
 * section becomes a section, and one dropped into another section keeps its
 * depth there. Null when the move cannot be written, which the caller treats
 * as a refusal rather than as an empty document.
 *
 * @param {"before"|"after"} position
 */
export function moveSectionInText(draggedNode, targetNode, position, headingsTree, fullText) {
  const flat = flattenHeadingsWithLines(headingsTree, fullText);
  const drop = resolveDrop(draggedNode, targetNode, position);
  if (!drop.ok) return null;

  const draggedRange = computeSectionRange(draggedNode, flat, fullText);
  const targetRange = computeSectionRange(targetNode, flat, fullText);

  // Where the block lands, in the text as it stands now. A sibling goes
  // before the target or past its whole subtree; a block entering a section
  // goes after the prose the section holds in its own name, which is where
  // its first subsection starts -- and at the end of the section when it has
  // none.
  let anchor;
  if (drop.mode === "into") {
    const firstChild = (targetNode.children ?? [])[0];
    anchor = firstChild ? computeSectionRange(firstChild, flat, fullText).from : targetRange.to;
  } else {
    anchor = position === "before" ? targetRange.from : targetRange.to;
  }

  const headingsInBlock = flat.filter((h) => h.pos >= draggedRange.from && h.pos < draggedRange.to);
  let draggedBlock = shiftHeadingLevels(fullText.slice(draggedRange.from, draggedRange.to), drop.delta, headingsInBlock, draggedRange.startLine);
  if (draggedBlock === null) return null;

  if (!draggedBlock.endsWith("\n\n")) {
    draggedBlock += "\n\n";
  }

  // The text without the moved block, and the landing point rewritten for it:
  // an anchor past the hole has moved back by the size of what was taken out.
  const withoutDragged = fullText.slice(0, draggedRange.from) + fullText.slice(draggedRange.to);
  const insertAt = anchor > draggedRange.from ? anchor - (draggedRange.to - draggedRange.from) : anchor;

  let beforeInsert = withoutDragged.slice(0, insertAt);
  if (beforeInsert.length > 0 && !beforeInsert.endsWith("\n")) {
    beforeInsert += "\n\n";
  }

  return beforeInsert + draggedBlock + withoutDragged.slice(insertAt);
}