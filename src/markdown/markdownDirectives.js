import { foldAttr, optionIsOn } from "./cellFold.js";
import { headingInlineHtml } from "../utils/headingInline";
import { PROOF_FAMILY } from "../config-defaults.js";
import { Directive, directiveOptions, directivesDefault } from "markdown-it-docutils";
import { stripShortCaption } from "./markdownFigureLists.js";
import { parseCsv, rectangular } from "./csvTable.js";

/**
 * The float class among a `:class:` list, if there is one.
 *
 * `:class:` carries it rather than an option of our own because mystmd knows
 * `:class:`, keeps it and passes it on, where it drops an option it has never
 * heard of -- with a warning -- before anything downstream can read it. One
 * word then styles the preview, reaches the HTML site and tells the LaTeX
 * export to wrap the figure.
 */
const FLOAT_CLASS = /^float-(left|right|center)$/;
const splitFloatClasses = (option) => {
  const all = [].concat(option ?? []).flatMap((c) => String(c).split(/\s+/)).filter(Boolean);
  return { float: all.find((c) => FLOAT_CLASS.test(c)) ?? null, rest: all.filter((c) => !FLOAT_CLASS.test(c)) };
};
import IMurMurHash from "imurmurhash";

// Remplace toutes les Admonitions par des MyST-like admonitions

const DEFAULT_TITLES = {
  admonition: "",
  attention: "Attention",
  caution: "Caution",
  danger: "Danger",
  error: "Error",
  important: "Important",
  hint: "Hint",
  note: "Note",
  seealso: "See Also",
  tip: "Tip",
  warning: "Warning",
};

const getBold = texte => {
  const match = texte.match(/^(?:\*\*|__)(.+?)(?:\*\*|__)$/);
  return match ? match : false;
};

/** Le seul token de bloc du corps est-il un paragraphe entièrement couvert par **gras** ? */
function extractBoldOnlyTitle(bodyTokens) {
  // bodyTokens attendu : [paragraph_open, inline, paragraph_close, ...reste]
  if (bodyTokens[0]?.type !== "paragraph_open" || bodyTokens[1]?.type !== "inline") return null;
  const title = getBold(bodyTokens[1].content);
  if (!title) return null;
  return { full: title[0], title: title[1] }; // paragraph_open, inline, paragraph_close
}


function extractHeadingTitle(bodyTokens) {
  if (bodyTokens[0]?.type !== "heading_open" || bodyTokens[1]?.type !== "inline" || bodyTokens[2]?.type !== "heading_close") return null;
  const title = bodyTokens[1].content ?? "";
  if (!title.trim()) return null;
  return {full: title, title: title, consumedCount: 3 };
}


/* ------------------------------------------------------------------ *
 * Constantes et utilitaires
 * ------------------------------------------------------------------ */

/** Noms d'admonitions reconnus comme `kind` lorsqu'ils apparaissent dans `:class:`. */
const ADMONITION_KINDS = ["attention", "caution", "danger", "error", "hint", "important", "note", "seealso", "tip", "warning"];

/** alias → nom canonique, d'après la doc mystmd. */
const OPTION_ALIASES = {
  name: "label",
  numbered: "enumerated",
  number: "enumerator",
};

/**
 * markdown-it-docutils n'a pas de mécanisme d'alias : les deux noms doivent être
 * déclarés dans `option_spec`, et on les réunifie ici. Le nom canonique explicite
 * l'emporte si les deux sont fournis.
 */
/**
 * Options that are a list of class names, whatever they look like.
 *
 * markdown-it-docutils' `class_option` splits them into an array, and every
 * directive downstream calls `.join(" ")` on them -- but a directive declaring
 * `rawOptions` never sees that parser and gets the line as a string, so the
 * join threw and the figure did not render at all. Normalising here rather
 * than at each call site: the function exists to tidy raw options, and the
 * two kinds of option were otherwise indistinguishable to their readers.
 */
const CLASS_OPTIONS = ["class", "figclass"];

const normalizeOptions = (options = {}) => {
  const out = { ...options };
  for (const [alias, canonical] of Object.entries(OPTION_ALIASES)) {
    if (alias in out) {
      if (!(canonical in out)) out[canonical] = out[alias];
      delete out[alias];
    }
  }
  for (const key of CLASS_OPTIONS) {
    if (typeof out[key] === "string") out[key] = out[key].split(/\s+/).filter(Boolean);
  }
  return out;
};

/**
 * Distingue trois états : option absente (`undefined`), drapeau nu ou valeur vraie
 * (`true`), valeur explicitement fausse (`false`). La distinction absent / false
 * est indispensable pour `open` : `:open: false` doit produire un dropdown fermé,
 * pas une admonition ordinaire.
 */
const asBoolOld = (v) => {
  if (v === undefined) {console.log("undefined"); return undefined};
  if (v === false) return false;
  if (v === "") {console.log("empty"); return false;}
  if (v === null || v === "") return true;
  return !/^(false|off|no|0)$/i.test(String(v).trim());
};

const asBool = (v) => {
  if (v === undefined) return undefined;
  const s = String(v ?? "").trim().toLowerCase();
  if (s === "") return true;                          // drapeau nu
  return !/^(false|off|no|0)$/.test(s);
};

/* ------------------------------------------------------------------ *
 * Directive
 * ------------------------------------------------------------------ */

class BaseAdmonitionV2 extends Directive {
  final_argument_whitespace = true;
  has_content = true;
  rawOptions = true;

  option_spec = {
    class: directiveOptions.class_option,
    label: directiveOptions.unchanged,
    name: directiveOptions.unchanged, // alias de label
    enumerated: directiveOptions.unchanged,
    numbered: directiveOptions.unchanged, // alias de enumerated
    enumerator: directiveOptions.unchanged,
    number: directiveOptions.unchanged, // alias de enumerator
    // `unchanged` et non `flag` : il faut pouvoir lire `false`.
    icon: directiveOptions.unchanged,
    open: directiveOptions.unchanged,
  };

  required_arguments = 0;
  optional_arguments = 1; // titre optionnel

  title = "";
  kind = "";
  /**
   * Vrai pour une sous-classe qui compose elle-même son titre complet.
   * `BaseNumberedV2` le fait — « Definition 1 (Trois) » — et passe le résultat
   * ici en argument : sans ce drapeau, la numérotation ci-dessous le prendrait
   * pour un titre d'auteur et le préfixerait une seconde fois.
   */
  selfNumbered = false;

  run(data) {
    const options = normalizeOptions(data.options);
    //const classes = options.class ? [...options.class] : [];
    const classes = [].concat(options.class ?? []).flatMap(c => String(c).split(/\s+/)).filter(Boolean);

    // Une classe nommant une admonition l'emporte sur le nom de la directive.
    // La première valide gagne, conformément à la spec.
    const kindFromClass = classes.find((c) => ADMONITION_KINDS.includes(c));
    const kind = kindFromClass ?? this.kind;

    const open = "open" in options ? asBool(options.open) : undefined;
    const showIcon = "icon" in options ? asBool(options.icon) : true;
    // `:open:` transforme l'admonition en dropdown même sans `:class: dropdown`.
    const isDropdown = classes.includes("dropdown") || open !== undefined;
    const isOpen = open ?? false;

    // --- Titre ---
    let titleContent = data.args[0]; // markdown brut, pas encore parsé
    let bodyText = data.body;
    const bodyMapStart = data.bodyMap[0];
    // Un titre écrit par l'auteur, par opposition au mot par défaut du type :
    // seul le premier est conservé entre parenthèses derrière le numéro.
    let authored = Boolean(titleContent);

    if (!titleContent) {
      const probe = this.nestedParse(data.body, data.bodyMap[0]);
      const headingResult = extractHeadingTitle(probe);
      const boldResult = extractBoldOnlyTitle(probe);
      const result = headingResult || boldResult;

      if (result) {
        const lines = data.body.split("\n");
        const index = lines.findIndex((line) => line.includes(result.full));

        titleContent = result.title;
        authored = true;
        bodyText = index >= 0 ? lines.slice(index + 1).join("\n") : data.body;
      } else {
        titleContent = this.title || DEFAULT_TITLES[kind] || "";
      }
    }

    // --- Numérotation ---
    // mystmd ne numérote pas le titre d'une admonition, même énumérée : le
    // numéro n'existe que dans le renvoi, qui envoie donc le lecteur chercher
    // un « Warning 2 » qu'aucune boîte ne porte. On l'affiche ici, et au même
    // endroit que pour les directives déjà numérotées (exercices, théorèmes),
    // de sorte que « Warning 2 (Mon titre) » se lise partout de la même façon.
    //
    // Le numéro n'est pas recalculé : il vient du balayage, seul à connaître
    // l'ordre de lecture, les inclusions et les réglages de numérotation.
    // Le rendu ne fait que l'afficher.
    const env = this.state?.env ?? {};
    const absoluteLine = data.map ? data.map[0] + (env.startLine ?? 0) - (env.chunkId ? 1 : 0) : null;
    const scanned = absoluteLine != null ? env.refMap?.byLine?.get(absoluteLine) : null;
    if (!this.selfNumbered && scanned?.number != null) {
      const base = displayLabel(this.state, kind, kind);
      titleContent = authored ? `${base} ${scanned.number} (${titleContent})` : `${base} ${scanned.number}`;
    }

    // --- Conteneur : <details> pour dropdown, <aside> sinon ---
    const containerTag = isDropdown ? "details" : "aside";
    const openToken = this.createToken("admonition_open", containerTag, 1, {
      map: data.map,
      block: true,
      //meta: { kind, enumerated: asBool(options.enumerated), enumerator: options.enumerator },
      meta: { kind, enumerated: false, enumerator: false },
    });

    if (classes.length) openToken.attrSet("class", classes.join(" "));
    openToken.attrJoin("class", "admonition");
    if (kind) openToken.attrJoin("class", kind);
    if (!showIcon) openToken.attrJoin("class", "no-icon");
    if (isDropdown && isOpen) openToken.attrSet("open", "");
    if (options.label) openToken.attrSet("id", options.label);

    const newTokens = [openToken];

    // --- Titre : <summary> pour dropdown, <header> sinon ---
    const titleTag = isDropdown ? "summary" : "header";
    const titleOpen = this.createToken("admonition_title_open", titleTag, 1);
    titleOpen.attrSet("class", "admonition-title");
    newTokens.push(titleOpen);
    newTokens.push(
      this.createToken("inline", "", 0, {
        map: [data.map[0], data.map[0]],
        content: titleContent,
        children: [],
      }),
    );
    newTokens.push(this.createToken("admonition_title_close", titleTag, -1, { block: true }));

    // --- Corps ---
    newTokens.push(...this.nestedParse(bodyText, bodyMapStart));
    newTokens.push(this.createToken("admonition_close", containerTag, -1, { block: true }));

    return newTokens;
  }
}

function makeAdmonition(kind) {
  return class extends BaseAdmonitionV2 {
    kind = kind;
  };
}

export const titledAdmonitions = {
  admonition: makeAdmonition("admonition"),
  attention: makeAdmonition("attention"),
  caution: makeAdmonition("caution"),
  danger: makeAdmonition("danger"),
  error: makeAdmonition("error"),
  important: makeAdmonition("important"),
  hint: makeAdmonition("hint"),
  note: makeAdmonition("note"),
  seealso: makeAdmonition("seealso"),
  tip: makeAdmonition("tip"),
  warning: makeAdmonition("warning"),
};

// https://github.com/executablebooks/markdown-it-docutils/blob/main/src/directives/images.ts
// figure-md seems to be a myst-parser (MyST+Sphinx) thing but the MyST project seems to be
// evolving away from Sphinx towards mystmd, so slim chance of mainlining this


const shared_option_spec = {
  alt: directiveOptions.unchanged,
  // docutils takes a length only for `height`, where it takes a length or a
  // percentage for `width` -- a restriction inherited from LaTeX, which has no
  // way to say "a tenth of the page" for a box. CSS has, and the preview is
  // CSS, so a percentage is accepted here and handed to the style like any
  // other length (see markdownImageSize). Refused, it was dropped in silence:
  // this directive reads its options raw, so an invalid one draws no error
  // block, and `:height: 10%` simply did nothing.
  //
  // What it means is what CSS means by it, a share of the containing block's
  // height, not a share of the image. mystmd follows docutils and may have a
  // word to say about it on export.
  height: directiveOptions.length_or_percentage_or_unitless,
  width: directiveOptions.length_or_percentage_or_unitless,
  scale: directiveOptions.percentage,
  target: directiveOptions.unchanged_required,
  class: directiveOptions.class_option,
  label: directiveOptions.unchanged,
  name: directiveOptions.unchanged, // alias de label
  enumerated: directiveOptions.unchanged,
  numbered: directiveOptions.unchanged, // alias de enumerated
  enumerator: directiveOptions.unchanged,
  number: directiveOptions.unchanged, // alias de enumerator
};

/**
 * How wide a floated figure should be.
 *
 * `:figwidth:` is the figure's own width and wins. Failing that, `:width:` --
 * the image's -- is taken, because a floated figure *is* its image plus a
 * caption, and an author who writes `:width: 10%` on one means the thing to be
 * a tenth of the column. Without this the stylesheet gave the figure 45 % and
 * the image inside it filled that, so `:width:` had no visible effect at all:
 * the rule `figure.float-* > img {width: 100%}` beats a presentational
 * attribute. The site has always read the image's width, so the two were
 * saying different things about the same document.
 *
 * A bare number is pixels, as it is for the attribute it comes from; a custom
 * property with no unit is simply invalid and would be dropped.
 */
function floatWidth(options) {
  const figure = options.figwidth && options.figwidth !== "image" ? options.figwidth : null;
  const raw = String(figure ?? options.width ?? "").trim();
  if (!raw || raw === "image") return null;
  return /^\d+(\.\d+)?$/.test(raw) ? `${raw}px` : raw;
}

class FigureMd extends directivesDefault.image {
  option_spec = {
    ...shared_option_spec,
    align: directiveOptions.create_choice(["left", "center", "right"]),
    figwidth: directiveOptions.length_or_percentage_or_unitless_figure,
    figclass: directiveOptions.class_option,
  };
  has_content = true;
  required_arguments = 0;
  optional_arguments = 1;
  run(data) {
    const openToken = this.createToken("figure_open", "figure", 1, {
      map: data.map,
      block: true,
    });
    if (data.options.figclass) {
      openToken.attrJoin("class", data.options.figclass.join(" "));
    }
    if (data.options.align) {
      openToken.attrJoin("class", `align-${data.options.align}`);
    }
    if (data.options.figwidth && data.options.figwidth !== "image") {
      openToken.attrSet("width", data.options.figwidth);
    }
    // The float belongs to the figure, not to the image inside it: it is the
    // figure and its caption that leave the flow together. `:figwidth:` then
    // becomes the width of what floats, which is the only reading that makes
    // sense once the text runs beside it.
    const floats = splitFloatClasses(data.options.class);
    if (floats.float) {
      openToken.attrJoin("class", floats.float);
      const width = floatWidth(data.options);
      if (width) openToken.attrSet("style", `--float-width: ${width}`);
    }
    let target;
    if (data.args.length > 0) {
      target = getTarget(this.state, openToken, data.args[0]);
      //openToken.attrJoin("class", "numbered");
    }

    let captionTokens = [];
    let legendTokens = [];
    let imageToken = null;
    // The figure's own metadata, not part of its legend. See
    // `stripShortCaption`: blanked, never removed, so the source map holds.
    if (data.body) data.body = stripShortCaption(data.body);
    if (data.body) {
      imageToken = this.state.md.parseInline(data.body.split("\n")[0], this.state.env)[0].children[0];
      imageToken.map = data.map;
      if (data.options.height) {
        imageToken.attrSet("height", data.options.height);
      }
      if (data.options.width) {
        imageToken.attrSet("width", data.options.width);
      }
      if (data.options.align) {
        imageToken.attrJoin("class", `align-${data.options.align}`);
      }
      if (floats.rest.length) {
        imageToken.attrJoin("class", floats.rest.join(" "));
      }

      const captionSplit = data.body.split("\n\n");
      if (captionSplit.length > 1) {
        const [caption, ...legendParts] = captionSplit.slice(1);
        const legend = legendParts.join("\n\n");
        const captionMap = data.bodyMap[0] + 2;
        const openCaption = this.createToken("figure_caption_open", "figcaption", 1, {
          block: true,
        });
        if (target?.number != null && target.number !== '') {
          openCaption.attrSet("data-number", `${target.number}`);
        } 
        const captionBody = this.nestedParse(caption, captionMap);
        const closeCaption = this.createToken("figure_caption_close", "figcaption", -1, {
          block: true,
        });
        captionTokens = [openCaption, ...captionBody, closeCaption];
        if (legend.trim()) {
          const legendMap = captionMap + caption.split("\n").length + 1;
          const openLegend = this.createToken("figure_legend_open", "", 1, {
            block: true,
          });
          const legendBody = this.nestedParse(legend, legendMap);
          const closeLegend = this.createToken("figure_legend_close", "", -1, {
            block: true,
          });
          legendTokens = [openLegend, ...legendBody, closeLegend];
        }
      }
    }
    const closeToken = this.createToken("figure_close", "figure", -1, { block: true });
    return [openToken, imageToken, ...captionTokens, ...legendTokens, closeToken];
  }
}


/** Numéro et cible depuis refMap. Retourne null si non trouvé. */
export const resolveTarget = (state, label) => (label ? (state?.env?.refMap?.byLabel?.get(label) ?? null) : null);

/** Pose l'ancre et retourne l'info de cible. Remplace newTarget. */
export const getTarget = (state, token, label) => {
  if (!label) return null;
  token.attrSet("id", label);
  const target = resolveTarget(state, label);
  if (target?.number != null) {
    token.attrJoin("class", "numbered");
    //token.attrSet("data-number", `${target.number}`);
  }
  return target;
};

/*
function newTarget(state, token, kind, label, title, silent = false) {
  const env = getDocState(state);
  const number = nextNumber(state, kind);
  const target = {
    label,
    kind,
    number,
    title,
  };
  if (!silent) {
    const meta = getNamespacedMeta(token);
    meta.target = target;
    token.attrSet("id", label);
    env.targets[label] = target;
  }
  return target;
}

function getDocState(state) {
  const env = state.env?.docutils ?? {};
  if (!env.targets) env.targets = {};
  if (!env.references) env.references = [];
  if (!env.numbering) env.numbering = {};
  if (!state.env.docutils) state.env.docutils = env;
  return env;
}

function nextNumber(state, kind) {
  const env = getDocState(state);
  if (env.numbering[kind] == null) {
    env.numbering[kind] = 1;
  } else {
    env.numbering[kind] += 1;
  }
  return env.numbering[kind];
}

function getNamespacedMeta(token) {
  const meta = token.meta?.docutils ?? {};
  if (!token.meta) token.meta = {};
  if (!token.meta.docutils) token.meta.docutils = meta;
  return meta;
}*/

class FigureExtended extends directivesDefault.image {
  rawOptions = true;
  option_spec = {
    ...shared_option_spec,
    align: directiveOptions.create_choice(["left", "center", "right"]),
    figwidth: directiveOptions.length_or_percentage_or_unitless_figure,
    figclass: directiveOptions.class_option,
  };
  has_content = true;
  required_arguments = 1;   // <-- changé : l'image est maintenant un argument obligatoire
  optional_arguments = 0;   // <-- changé : plus d'argument optionnel pour le label (voir remarque plus bas)
  run(data) {
    // Like every other directive here: the aliases declared in option_spec are
    // unified once, at the top, and nothing below reads data.options directly.
    // Reading the raw options is what made this directive answer to :name: and
    // ignore :label:, while the scan that numbers it accepted both.
    const options = normalizeOptions(data.options);
    const openToken = this.createToken("figure_open", "figure", 1, {
      map: data.map,
      block: true,
    });
    if (options.figclass) {
      openToken.attrJoin("class", options.figclass.join(" "));
    }
    if (options.align) {
      openToken.attrJoin("class", `align-${options.align}`);
    }
    if (options.figwidth && options.figwidth !== "image") {
      openToken.attrSet("width", options.figwidth);
    }
    // The float belongs to the figure, not to the image inside it: it is the
    // figure and its caption that leave the flow together, and `:figwidth:`
    // then becomes the width of what floats.
    const floats = splitFloatClasses(options.class);
    if (floats.float) {
      openToken.attrJoin("class", floats.float);
      const width = floatWidth(options);
      if (width) openToken.attrSet("style", `--float-width: ${width}`);
    }
    let target;
    if (options.label) {
      target = getTarget(this.state, openToken, options.label);
    }

    // The parent reads `data.options` itself, not the normalised copy, and
    // calls `.join` on the classes -- so it is handed the array, without the
    // float class, which belongs to the figure and has already been put
    // there. An empty list is dropped rather than passed: it would otherwise
    // join to "" and leave an empty class attribute on the image.
    const imageToken = this.create_image({
      ...data,
      options: { ...data.options, class: floats.rest.length ? floats.rest : undefined },
    });
    imageToken.map = [data.map[0], data.map[0]];
    if (options.height) imageToken.attrSet("height", options.height);
    if (options.width) imageToken.attrSet("width", options.width);
    if (options.align) imageToken.attrJoin("class", `align-${options.align}`);


    let captionTokens = [];
    let legendTokens = [];
    // The figure's own metadata, not part of its legend. See
    // `stripShortCaption`: blanked, never removed, so the source map holds.
    if (data.body) data.body = stripShortCaption(data.body);
    if (data.body) {
      const [caption, ...legendParts] = data.body.split("\n\n");
      const legend = legendParts.join("\n\n");
      const captionMap = data.bodyMap[0];
      const openCaption = this.createToken("figure_caption_open", "figcaption", 1, { block: true });
      //if (target) openCaption.attrSet("data-number", `${target.number ?? ''}`);
      if (target?.number != null && target.number !== '') {
        openCaption.attrSet("data-number", `${target.number}`);
      } 
      const captionBody = this.nestedParse(caption, captionMap);
      const closeCaption = this.createToken("figure_caption_close", "figcaption", -1, { block: true });
      captionTokens = [openCaption, ...captionBody, closeCaption];
      if (legend.trim()) {
        const legendMap = captionMap + caption.split("\n").length + 1;
        const openLegend = this.createToken("figure_legend_open", "", 1, { block: true });
        const legendBody = this.nestedParse(legend, legendMap);
        const closeLegend = this.createToken("figure_legend_close", "", -1, { block: true });
        legendTokens = [openLegend, ...legendBody, closeLegend];
      }
    }
    const closeToken = this.createToken("figure_close", "figure", -1, { block: true });
    return [openToken, imageToken, ...captionTokens, ...legendTokens, closeToken];
  }
}


export class TableDirective extends Directive {
  rawOptions = true;
  required_arguments = 0;
  optional_arguments = 1;
  final_argument_whitespace = true;
  has_content = true;

  option_spec = {
    width: directiveOptions.length_or_percentage_or_unitless,
    class: directiveOptions.class_option,
    name: directiveOptions.unchanged,
    label: directiveOptions.unchanged,
    align: directiveOptions.create_choice(["left", "center", "right"]),
  };

  run(data) {
    this.assert_has_content(data);
    const options = normalizeOptions(data.options);
    //const classes = options.class ? [...options.class] : [];
    const classes = [].concat(options.class ?? []).flatMap(c => String(c).split(/\s+/)).filter(Boolean);


    // 1. Parser le corps pour obtenir les tokens du tableau Markdown natif
    // Same as for a figure: the line is the table's metadata, and handed to
    // the table parser it is a row that is not one.
    const bodyTokens = this.nestedParse(stripShortCaption(data.body), data.bodyMap[0]);

    // Chercher le token table_open
    const tableOpenIndex = bodyTokens.findIndex((t) => t.type === "table_open");

    if (tableOpenIndex === -1) {
      throw new Error(
        "Directive content must be a markdown table (ex: | Header | ... |)"
      );
    }

    const tableOpen = bodyTokens[tableOpenIndex];

    // 2. Appliquer les options sur le token table_open
    if (data.options.align) {
      tableOpen.attrJoin("class", `align-${data.options.align}`);
    }
    if (data.options.class) {
      tableOpen.attrJoin("class", classes.join(" "));
    }
    if (data.options.width) {
      tableOpen.attrSet("style", `width: ${data.options.width}`);
    }

    // 3. Générer le caption si un argument est présent
    // Cible : ancre sur la table, numéro sur la légende.
    //p const info = options.label ? this.state?.env?.refMap?.byLabel?.get(options.label) : null;
    //p if (options.label) tableOpen.attrSet("id", options.label);
    //console.log("label:", options.label, "| info:", info, "| refMap:", !!this.state?.env?.refMap);
    
    const info = getTarget(this.state, tableOpen, options.label);

    const captionTokens = [];
    if (data.args.length && data.args[0]) {
      const openCaption = this.createToken("table_caption_open", "caption", 1);
      if (info?.number != null) {
        openCaption.attrSet("data-number", `${info.number}`);
        openCaption.attrJoin("class", "numbered");
      }

      captionTokens.push(openCaption);
      const prefix = info?.number != null ? `Table ${info.number}: ` : "";
      captionTokens.push(
        this.createToken("inline", "", 0, {
          map: [data.map[0], data.map[0]],
          content: data.args[0],  // prefix +
          children: [],
        })
      );
      
      captionTokens.push(this.createToken("table_caption_close", "caption", -1));
    }

    // 4. Injecter la légende juste après <table_open>
    const resultTokens = [...bodyTokens];
    resultTokens.splice(tableOpenIndex + 1, 0, ...captionTokens);

    return startAtDirective(resultTokens, data.map);
  }
}

/**
 * Make a directive's table start at the directive's own line.
 *
 * The inline projection keys a top-level element by the smallest line id
 * inside it. A table's ids sit on its rows, so the smallest was the first
 * row's line and the `:::{table}` above it belonged to no block of its own
 * -- it showed as source while the table stayed rendered, and the block one
 * then edited began at the first row.
 *
 * Moving the first row's line up to the directive's fixes both ends at once.
 * It costs that row its own entry in the line map, which only the scroll
 * sync reads, and which the row below still provides.
 */
function startAtDirective(tokens, map) {
  const first = tokens.find((t) => t.type === "tr_open");
  if (first && map?.[0] != null) first.map = [map[0], map[0] + 1];
  return tokens;
}

class ListTableExtended extends directivesDefault["list-table"] {
  constructor(...args) {
    super(...args);

    this.option_spec = {
      ...this.option_spec,
      ...shared_option_spec,
      align: directiveOptions.create_choice(["left", "center", "right"]),
      label: directiveOptions.unchanged,
    };
  }
  
  run(data) {

    const options = normalizeOptions(data.options);
    const tokens = super.run(data);

    const tableOpen = tokens.find((t) => t.type === "table_open");
    if (!tableOpen) return tokens;

    // Options supplémentaires
    if (options.align) tableOpen.attrJoin("class", `align-${options.align}`);
    if (options.class) {
      tableOpen.attrJoin("class", [].concat(options.class).flatMap((c) => String(c).split(/\s+/)).filter(Boolean).join(" "));
    }
    if (options.width) tableOpen.attrSet("style", `width: ${options.width}`);

    // Cible et numéro
    const info = getTarget(this.state, tableOpen, options.label);
    if (info?.number != null) {
      const caption = tokens.find((t) => t.type === "table_caption_open");
      if (caption) caption.attrSet("data-number", `${info.number}`);
    }

    return startAtDirective(tokens, data.map);
  }
}



/* ------------------------------------------------------------------ *
 * Directives numérotées : exercices, solutions, preuves
 *
 * À ajouter dans markdownDirectives.js, après `titledAdmonitions`.
 * Le numéro vient de `refMap` (produit par scanTargets), et non du
 * compteur interne `nextNumber` — sinon les numéros affichés ne
 * correspondraient pas à ceux que résolvent {ref} et {numref}.
 * ------------------------------------------------------------------ */

const NUMBERED_TITLES = {
  exercise: "Exercise",
  solution: "Solution",
  // The proof family's labels come from the same table as its numbering, so a
  // kind cannot be added to one and forgotten in the other.
  ...Object.fromEntries(Object.entries(PROOF_FAMILY).map(([name, [, label]]) => [name, label])),
};

/** Entrée de refMap correspondant à cette directive, par label. */
const targetFor = (state, label) => {
  if (!label) return null;
  return state?.env?.refMap?.byLabel?.get(label) ?? null;
};

/** Libellé configuré pour cette directive (frontmatter), sinon celui de la table. */
const displayLabel = (state, name, kind) => {
  const kindLabel = state?.env?.kindLabel ?? {};
  return kindLabel[name] ?? kindLabel[kind] ?? NUMBERED_TITLES[name] ?? name;
};

class BaseNumberedV2 extends BaseAdmonitionV2 {
  /** Nom de la directive, pour retrouver son libellé configuré. */
  name = "";
  /** Le titre complet est construit par `buildTitle` ci-dessous. */
  selfNumbered = true;

  /**
   * Construit « Exercise 3 », « Exercise 3 (Mon titre) » ou « Exercise ».
   * Surchargée par Solution, qui hérite du numéro de son exercice.
   */
  buildTitle(data, options, userTitle) {
    const base = displayLabel(this.state, this.name, this.kind);
    const target = targetFor(this.state, options.label);
    const number = target?.number;

    const head = number != null ? `${base} ${number}` : base;
    return userTitle ? `${head} (${userTitle})` : head;
  }

  run(data) {
    const options = normalizeOptions(data.options);
    // L'argument est un titre libre ; on le retire avant de déléguer,
    // pour reconstruire le titre complet ici.
    const userTitle = (data.args[0] ?? "").trim();
    const withoutArg = { ...data, args: [this.buildTitle(data, options, userTitle)] };
    return super.run(withoutArg);
  }
}

/** `solution` prend en argument obligatoire le label de l'exercice résolu. */
class Solution extends BaseNumberedV2 {
  kind = "solution";
  name = "solution";
  required_arguments = 1;
  optional_arguments = 0;

  buildTitle(data, options) {
    const exerciseLabel = (data.args[0] ?? "").trim();
    const exercise = targetFor(this.state, exerciseLabel);
    const base = displayLabel(this.state, "solution", "solution");

    if (!exercise) return base;
    const exBase = displayLabel(this.state, exercise.name ?? "exercise", exercise.kind);
    // « Solution to Exercise 3 », ou « Solution to Mon titre » si non numérotée.
    const ref = exercise.number != null ? `${exBase} ${exercise.number}` : exercise.title || exBase;
    return `${base} to ${ref}`;
  }
}

function makeNumbered(name, kind) {
  return class extends BaseNumberedV2 {
    kind = kind;
    name = name;
  };
}

/**
 * Les formes « gated » : deux fences indépendantes, contenu au niveau racine.
 * `-start` se comporte comme la directive normale mais n'émet pas de clôture ;
 * `-end` n'émet que la clôture.
 */
function makeGatedStart(name, kind) {
  return class extends BaseNumberedV2 {
    kind = kind;
    name = name;
    has_content = false;
    run(data) {
      // On retire le token de fermeture produit par BaseAdmonitionV2.
      return super.run({ ...data, body: "", bodyMap: data.bodyMap ?? data.map }).slice(0, -1);
    }
  };
}

function makeGatedEnd(kind) {
  return class extends Directive {
    has_content = false;
    run() {
      return [this.createToken("admonition_close", "aside", -1, { block: true })];
    }
  };
}

/**
 * The proof family, in its three spellings.
 *
 * mystmd registers these directives only under `prf:<kind>` and, since 1.11.0,
 * `proof:<kind>`; a bare `{theorem}` is unknown to it, and an unknown directive
 * loses its children at parse time, so the block vanishes from a LaTeX or PDF
 * export without ever reaching the template. The prefixed spellings are
 * therefore what makes a document exportable, `proof:` being the one mystmd now
 * prefers and `prf:` the one that also works with 1.10 and earlier. The bare
 * names stay registered: they are what the documents written before this use.
 *
 * The key is the spelling in the document; the name passed to makeNumbered is
 * the internal identity, which drives the label, the CSS class and the
 * frontmatter key -- so the three spellings are one and the same directive, and
 * share one counter through their kind. The table itself lives in
 * config-defaults.js, beside the numbering it governs.
 */
const proofDirectives = Object.fromEntries(
  Object.entries(PROOF_FAMILY).flatMap(([name, [kind]]) => {
    const directive = makeNumbered(name, kind);
    return [[name, directive], [`proof:${name}`, directive], [`prf:${name}`, directive]];
  }),
);

export const numberedDirectives = {
  ...proofDirectives,
  exercise: makeNumbered("exercise", "exercise"),
  solution: Solution,
  "exercise-start": makeGatedStart("exercise", "exercise"),
  "exercise-end": makeGatedEnd("exercise"),
  "solution-start": makeGatedStart("solution", "solution"),
  "solution-end": makeGatedEnd("solution"),
};

/* ------------------------------------------------------------------ *
 * Directive math : accepter enumerated / numbered
 *
 * Le renderer math_block lit déjà `token.meta?.numbered` ; il suffit de
 * le renseigner depuis les options.
 * ------------------------------------------------------------------ */

class MathNumbered extends directivesDefault.math {
  rawOptions = true;

  run(data) {
    const options = normalizeOptions(data.options);
    const tokens = super.run(data);
    const token = tokens[0];
    if (!token) return tokens;

    if (data.map) token.map = data.map;

    const label = options.label;
    // Absent = on suit la configuration globale ; présent = surcharge locale.
    const explicit = "enumerated" in options ? asBool(options.enumerated) : undefined;

    token.meta = token.meta ?? {};
    if (label) {
      token.meta.label = label;
      token.attrSet("id", label);
    }
    if (explicit !== undefined) token.meta.enumerated = explicit;
    token.meta.numbered = !!label;

    return tokens;
  }
}

export const mathDirectives = {
  math: MathNumbered,
};



/**
 * `{csv-table}` -- a table written as comma-separated values.
 *
 * mystmd knows this directive and exports it as a real LaTeX `tabular`;
 * `markdown-it-docutils` does not, its table family stopping at
 * `list-table`, so the preview is ours to draw. What follows therefore has
 * one obligation above all: to read a document exactly as mystmd reads it,
 * since the same source goes to both. The option names are mystmd's, their
 * defaults are mystmd's, and `csvTable.js` reproduces the behaviour of the
 * CSV reader it hands the body to -- checked against its own output, row by
 * row, on the cases that decide it: a quoted field holding the separator, a
 * doubled quote, a newline inside a field.
 *
 * Why a CSV table at all, next to `{list-table}` and a pipe table: a CSV
 * stays legible in the source, and it travels to and from a spreadsheet
 * without losing anything. Its limit is the other side of the same coin --
 * a cell is one line of text, so anything a cell cannot hold on one line
 * belongs in a `{list-table}`.
 *
 * The tokens are built here rather than by handing a pipe table to the
 * markdown parser, which would have been shorter: a pipe table admits one
 * header row and mystmd admits as many as `:header-rows:` says, plus
 * whatever `:header:` adds in front. Writing the tokens is what lets the two
 * agree.
 *
 * `:file:` is not supported, and deliberately: mystmd carries it commented
 * out in its own source, so a document using it would preview here and
 * export as nothing.
 */
export class CsvTableDirective extends Directive {
  rawOptions = true;
  required_arguments = 0;
  optional_arguments = 1;
  final_argument_whitespace = true;
  has_content = true;

  option_spec = {
    // Rows put in front of the body's own, in the same CSV format.
    header: directiveOptions.unchanged,
    "header-rows": directiveOptions.unchanged,
    class: directiveOptions.class_option,
    align: directiveOptions.create_choice(["left", "center", "right"]),
    // `delim`, not `delimiter`: mystmd spells it short, and `tab` and `space`
    // stand for the characters they name.
    delim: directiveOptions.unchanged,
    keepspace: directiveOptions.unchanged,
    quote: directiveOptions.unchanged,
    escape: directiveOptions.unchanged,
    name: directiveOptions.unchanged,
    label: directiveOptions.unchanged,
    enumerated: directiveOptions.unchanged,
    numbered: directiveOptions.unchanged,
    enumerator: directiveOptions.unchanged,
    number: directiveOptions.unchanged,
  };

  run(data) {
    this.assert_has_content(data);
    const options = normalizeOptions(data.options);
    const csv = {
      delim: data.options?.delim,
      quote: data.options?.quote,
      escape: data.options?.escape,
      keepspace: optionIsOn(data.options?.keepspace),
    };

    const headerRows = options.header === undefined ? [] : parseCsv(options.header, csv);
    const bodyRows = parseCsv(data.body, csv);
    // Padded together and not apart: a header and a body of different widths
    // are one table, and the widest row sets it.
    const rows = rectangular([...headerRows, ...bodyRows]);
    if (!rows.length) throw new Error("A csv-table needs at least one row of data");

    const declared = Number.parseInt(String(options["header-rows"] ?? "0"), 10);
    const headCount = Math.min(rows.length, headerRows.length + (Number.isFinite(declared) ? Math.max(0, declared) : 0));

    const classes = []
      .concat(options.class ?? [])
      .flatMap((c) => String(c).split(/\s+/))
      .filter(Boolean);

    const tableOpen = this.createToken("table_open", "table", 1, { block: true, map: data.map });
    if (options.align) tableOpen.attrJoin("class", `align-${options.align}`);
    if (classes.length) tableOpen.attrJoin("class", classes.join(" "));

    // The anchor and the number, exactly as the other table directives get
    // them: the id lands on the table, the number on the caption.
    const info = getTarget(this.state, tableOpen, options.label);

    const tokens = [tableOpen];

    if (data.args.length && data.args[0]) {
      const openCaption = this.createToken("table_caption_open", "caption", 1);
      if (info?.number != null) {
        openCaption.attrSet("data-number", `${info.number}`);
        openCaption.attrJoin("class", "numbered");
      }
      tokens.push(openCaption);
      tokens.push(this.createToken("inline", "", 0, { map: [data.map[0], data.map[0]], content: data.args[0], children: [] }));
      tokens.push(this.createToken("table_caption_close", "caption", -1));
    }

    const firstLine = data.bodyMap?.[0] ?? data.map?.[0] ?? 0;
    const optionRows = headerRows.length;
    /**
     * The source line a row sits on.
     *
     * Rows written in `:header:` are not in the body at all; they are given
     * the directive's own first line, which is where their text is.
     *
     * This matters more than it looks. `markdownSourceMap` ignores
     * `table_open` -- a table is addressed by its rows -- and stamps the line
     * id on `tr_open`, exactly as the markdown table parser maps it. Without
     * these, the block has no line anywhere, and the inline projection, which
     * knows a block only by its line, showed nothing at all while the preview
     * showed the table.
     */
    const lineOf = (r) => {
      // The first row carries the directive's own opening line, and that is
      // what makes the block start there. The inline projection keys a table
      // by the *smallest* line id found inside it; with the rows' own lines
      // only, the smallest was the first row's, so `:::{csv-table}` fell
      // outside the block -- editable on its own while the table stayed
      // rendered beside it.
      if (r === 0) return data.map?.[0] ?? firstLine;
      return r < optionRows ? (data.map?.[0] ?? firstLine) : firstLine + (r - optionRows);
    };

    const section = (openType, closeType, cellTag, from, to) => {
      if (from >= to) return;
      tokens.push(this.createToken(openType, openType.replace("_open", ""), 1, { block: true, map: [lineOf(from), lineOf(to - 1) + 1] }));
      for (let r = from; r < to; r++) {
        tokens.push(this.createToken("tr_open", "tr", 1, { block: true, map: [lineOf(r), lineOf(r) + 1] }));
        for (const cell of rows[r]) {
          tokens.push(this.createToken(`${cellTag}_open`, cellTag, 1));
          // Parsed as markdown, as mystmd parses each cell as MyST: a cell
          // may hold emphasis, a link or a reference, and a reader who wrote
          // one expects to see it.
          tokens.push(this.createToken("inline", "", 0, { map: [lineOf(r), lineOf(r)], content: cell, children: [] }));
          tokens.push(this.createToken(`${cellTag}_close`, cellTag, -1));
        }
        tokens.push(this.createToken("tr_close", "tr", -1, { block: true }));
      }
      tokens.push(this.createToken(closeType, closeType.replace("_close", ""), -1, { block: true }));
    };

    section("thead_open", "thead_close", "th", 0, headCount);
    section("tbody_open", "tbody_close", "td", headCount, rows.length);

    tokens.push(this.createToken("table_close", "table", -1, { block: true }));
    return tokens;
  }
}

export default {
  "figure-md": FigureMd,
  "figure-perso": FigureExtended,
  "figure": FigureExtended,
  table: TableDirective,
  "list-table":ListTableExtended,
  "csv-table": CsvTableDirective,
  math: MathNumbered,
};

/* ----------------------------------------------------------------- - *

/* ----------------------- ------------------------------------------- *
 * toc / table-of-contents / contents directive
 *
 * Inserts a table of contents based on the document’s headings.
 
* Supported options:
 *   :depth: N          — maximum depth (default: all levels)
 *   :class: …          — additional CSS classes
 *   :label: …          — CSS ID (alias: name)
 *   :enumerated: …     — numbers the TOC itself within the document (for {numref}, future use)
 
* Optional argument   — title displayed above the list
 *
 * Links in the TOC:
 *   – headings with a label (label)=  →  href="#label"
 *   – headings without a label              →  href="#hpos-{pos}"
 *     (corresponding ID set by markdownHeadings.js via headingPosMap)
 
*
 * pos is the same integer as data-heading-pos in the side TOC.
 * ------------------------------------------------------------------ */

function escapeHtml(str) {
  return String(str ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

/**
 * Constructs a Map (number|text) → label from the “sec” entries in refMap,
 * used to find the explicit anchor of a heading.
 */
function buildSectionLabelMap(refMap) {
  const map = new Map();
  if (!refMap?.byLabel) return map;
  for (const [label, info] of refMap.byLabel.entries()) {
    if (info.kind !== "sec") continue;
    const key = `${info.number ?? ""}|${info.title ?? ""}`;
    if (!map.has(key)) map.set(key, label);
  }
  return map;
}

/**
 * A strictly positive integer.
 *
 * docutils has positive_int, markdown-it-docutils does not, so
 * directiveOptions.positive_int was undefined: the option had no validator at
 * all, and ":depth:" was rejected as unknown rather than parsed.
 */
const positiveInt = (value) => {
  const n = directiveOptions.int(value);
  if (n < 1) throw new directiveOptions.OptionSpecError(`Value "${value}" must be a positive integer`);
  return n;
};

/** Returns the href anchor for a heading node. */
function anchorFor(node, sectionLabelMap) {
  // Priority 1: explicit label (label)=
  const key = `${node.number ?? ""}|${node.text ?? ""}`;
  const label = sectionLabelMap.get(key);
  if (label) return label;
  // Priority 2: ID based on the pos (character offset in the source)
  // — same value as data-heading-pos in the side TOC.
  return `hpos-${node.pos}`;
}

/**
 * The headings a {toc} should list, given where it sits.
 *
 * "page" is the whole document. "section" keeps only the section containing
 * the directive: the last heading starting at or before it, whose children
 * become the list. Numbers are untouched -- they stay the full page numbers
 * ("1.1", "1.1.1"), as mystmd does.
 *
 * "children" and "project" describe a multi-page project, which a single
 * document does not have; they fall back to the page and say so once.
 *
 * @param {Array} tree      numbered headings, annotated with their line
 * @param {string} context  page | section | children | project
 * @param {number|null} line  1-based source line of the directive
 */
function tocScope(tree, context, line) {
  if (context === "children" || context === "project") {
    console.warn(`[toc] :context: ${context} needs a multi-page project; listing the page instead`);
    return tree;
  }
  if (context !== "section" || line == null) return tree;

  // Walk in document order and keep the last heading that starts before the
  // directive: that is the section it is written in.
  let enclosing = null;
  const visit = (nodes) => {
    for (const node of nodes) {
      if (node.line != null && node.line <= line) {
        enclosing = node;
        visit(node.children ?? []);
      }
    }
  };
  visit(tree);
  if (!enclosing) return tree;   // written before any heading
  return enclosing.children ?? [];
}

/**
 * Recursively builds the nested <ul> HTML with links.
 *
 * `showNumbers` has to be passed in: the heading tree carries its numbers
 * whether or not they are displayed -- they are computed once and used for
 * anchors and cross-references too -- so testing `node.number` answers
 * "is it numbered", never "should it be shown". The sidebar outline asks the
 * same question of `userSettings` and strips the numbers itself; here the
 * answer travels through `env.headingMap.active`, so the markdown layer does
 * not have to know the interface exists.
 */
function buildTocList(nodes, maxDepth, sectionLabelMap, depth = 1, md = null, showNumbers = true) {
  if (!nodes?.length || depth > maxDepth) return "";
  const items = nodes
    .filter((n) => !n.isTitle)
    .map((node) => {
      const anchor = anchorFor(node, sectionLabelMap);
      // The number as computed by headingNumbering, shown only when heading
      // numbering is on -- see showNumbers above.
      const num =
        showNumbers && node.number
          ? `<span class="toc-number">${escapeHtml(node.number)}</span> `
          : "";
      const children =
        node.children?.length && depth + 1 <= maxDepth
          ? buildTocList(node.children, maxDepth, sectionLabelMap, depth + 1, md, showNumbers)
          : "";
      // The heading tree stores the source text, so an entry showed its markup
      // as written -- asterisks, backticks, dollars. Rendered inline here.
      return `<li><a href="#${escapeHtml(anchor)}">${num}${headingInlineHtml(md, node.text)}</a>${children}</li>`;
    })
    .join("\n");
  return `<ul style="list-style: none;">\n${items}\n</ul>`;
}

class TocDirective extends Directive {
  rawOptions = true;
  required_arguments = 0;
  optional_arguments = 1; // titre optionnel
  final_argument_whitespace = true;
  // The directive has nothing to say in its body, but writing ":::{toc}" and
  // pressing Enter leaves a blank line there, and refusing content turned that
  // into an error. Accept a body and ignore it.
  has_content = true;

  option_spec = {
    depth:      positiveInt,
    maxdepth:   positiveInt,                      // alias MyST
    class:      directiveOptions.class_option,
    label:      directiveOptions.unchanged,
    name:       directiveOptions.unchanged,       // alias of label
    enumerated: directiveOptions.unchanged,
    numbered:   directiveOptions.unchanged,       // alias of enumerated
    context:    directiveOptions.unchanged,       // page | section | children | project
    kind:       directiveOptions.unchanged,       // alias of context
    dropdown:   directiveOptions.unchanged,       // makes the TOC collapsible (<details>)
    open:       directiveOptions.unchanged,       // pre-opens the dropdown
  };

  run(data) {
    const options = normalizeOptions(data.options);
    const maxDepth = options.depth ?? options.maxdepth ?? Infinity;
    const classes = [].concat(options.class ?? [])
      .flatMap((c) => String(c).split(/\s+/)).filter(Boolean);
    const labelId = options.label;
    // :enumerated: refers to the numbering of the table of contents itself, not
    // the section numbers. Section numbers come from numberedHeadings, and are
    // shown or not according to the global heading-numbering switch.

    // Dropdown: enabled if :dropdown: is present or if the “dropdown” class is in :class:
    const isDropdown = options.dropdown !== undefined || classes.includes("dropdown");
    const isOpen = options.open !== undefined;
    const title = data.args[0] ?? (isDropdown ? "Contents" : "");

    const headings = this.state?.env?.numberedHeadings ?? [];
    const sectionLabelMap = buildSectionLabelMap(this.state?.env?.refMap);

    // Absolute line of the directive, computed as markdownSourceMap does: the
    // token map is relative to the chunk being parsed.
    const env = this.state?.env ?? {};
    const tocLine = data.map
      ? data.map[0] + (env.startLine ?? 0) - (env.chunkId ? 1 : 0)
      : null;
    const context = String(options.context ?? options.kind ?? "page").trim().toLowerCase();
    const scoped = tocScope(headings, context, tocLine);

    // Depth counts levels below the context, so a sectioned toc with :depth: 1
    // lists that section's direct subsections.
    // `active` is what text.js read from the heading-numbering setting. An env
    // that does not carry it at all is left as it was, numbers shown: absent is
    // "unknown", not "off".
    const showNumbers = env.headingMap?.active ?? true;
    const listHtml = buildTocList(scoped, maxDepth, sectionLabelMap, 1, this.state?.md, showNumbers);

    const classAttr = ["toc", ...classes].join(" ");
    const idAttr = labelId ? ` id="${escapeHtml(labelId)}"` : "";

    let html;
    if (isDropdown) {
      const openAttr = isOpen ? " open" : "";
      const summaryHtml = `<summary class="toc-title">${escapeHtml(title)}</summary>\n`;
      html = `<details class="${classAttr}"${idAttr}${openAttr}>\n${summaryHtml}${listHtml}\n</details>\n`;
    } else {
      const titleHtml = title
        ? `<p class="toc-title">${escapeHtml(title)}</p>\n`
        : "";
      html = `<nav class="${classAttr}"${idAttr}>\n${titleHtml}${listHtml}\n</nav>\n`;
    }
    const token = this.createToken("html_block", "", 0, {
      map: data.map,
      block: true,
    });
    token.content = html;
    return [token];
  }
}

export const tocDirectives = {
  toc: TocDirective,
  "table-of-contents": TocDirective,
  tableofcontents: TocDirective,
  contents: TocDirective,
  toctree: TocDirective,
};

// ─── CodeCellDirective ────────────────────────────────────────────────────────

/** Encode le code Python en base64 UTF-8-safe pour l'attribut data-code. */
function _encodeCode(s) {
  return btoa(unescape(encodeURIComponent(s)));
}

/**
 * Directive MyST pour les cellules de code exécutable Pyodide.
 *
 * Syntaxe :
 *   ```{code-cell} python
 *   :linenos:
 *   :packages: numpy, scipy
 *   :tags: hide-input
 *
 *   import numpy as np
 *   print(np.pi)
 *   ```
 */
class CodeCellDirective extends Directive {
  required_arguments = 0;
  optional_arguments = 1; // langage (python, etc.) — informatif
  has_content = true;
  /**
   * Les options arrivent telles qu'elles sont écrites, sans conversion.
   *
   * La bibliothèque, laissée à elle-même, remplace une valeur `false` par une
   * chaîne vide avant d'appeler le convertisseur : `:linenos: false` devenait
   * indiscernable de `:linenos:` nu et allumait donc les numéros de ligne,
   * tandis que `:linenos: true` était rejeté comme « aucun argument permis ».
   * Or la spécification mystmd en fait un booléen, et mystmd l'honore. Ici les
   * valeurs sont lues brutes et interprétées par `optionIsOn`.
   *
   * Ce mode fait perdre la vérification des options inconnues, que `run()`
   * refait donc lui-même : `option_spec` ci-dessous reste la déclaration de ce
   * qui est permis, même si la bibliothèque ne s'en sert plus.
   */
  rawOptions = true;
  option_spec = {
    linenos:  directiveOptions.unchanged,    // numéros de ligne : nu, true ou false
    // Numérotation de cette cellule-ci, par-dessus le réglage du frontmatter :
    // `:enumerated: false` laisse la légende s'afficher sans son préfixe, comme
    // pour une figure. Le balayage les lit et n'avance pas le compteur pour un
    // élément non numéroté ; elles sont déclarées ici pour ne pas être rejetées
    // comme options inconnues.
    enumerated: directiveOptions.unchanged,
    numbered:   directiveOptions.unchanged,  // alias de enumerated
    // Whether the code shows. `:open: false` opens the cell folded, and a
    // cell with no such option opens showing its code. `:fold:` is the older
    // spelling of the same thing the other way round, still read because
    // documents carry it; `:open:` wins when both are written.
    //
    // The chevron does not write either of them. It used to, and the writing
    // was the whole trouble: an edit made in answer to a view gesture
    // re-renders the document under the hand that made it. The option belongs
    // to the author, the chevron to the reader. See src/markdown/cellFold.js.
    open:     directiveOptions.unchanged,
    fold:     directiveOptions.unchanged,
    packages: directiveOptions.unchanged,    // paquets supplémentaires, virgule-séparés
    tags:     directiveOptions.unchanged,    // tags de cellule (métadonnées)
    figwidth: directiveOptions.unchanged,    // largeur des figures : "60%", "20em"...
    // Parameters of the cell, not widgets: `n = 1..100 step 1, amp = 0.1..5`
    // declares the *range*; the current value stays in the code, where
    // applying a control writes it. See src/markdown/cellParams.js.
    params:   directiveOptions.unchanged,
    // Ces trois-là ne servent qu'à l'export : l'aperçu montre la figure telle
    // que la cellule l'a produite, l'export la met en figure numérotée. Elles
    // sont lues ici pour être transmises, et parce qu'une option inconnue
    // devient une DirectiveError qui masque la cellule entière.
    align:    directiveOptions.unchanged,    // left | center | right
    caption:  directiveOptions.unchanged,    // légende, sous la figure
    // What the cell says it is, in its own toolbar -- and nothing else.
    //
    // `:caption:` already did that, and did one thing more: mystmd reads it,
    // makes the cell a figure and advances the figure counter, so a cell
    // labelled for the reader's convenience renumbered every figure after it
    // and a reference to it read "Figure 7". That is a defensible reading of
    // the word caption; it is simply not what one wants from a line of
    // explanation above a piece of code.
    //
    // So this one is the editor's alone. mystmd does not know the option --
    // it says so once per cell, and `summarise` in mystExport.js drops that
    // one line, having put the option there itself -- and therefore neither
    // numbers nor references anything. A cell that wants both writes both:
    // the description is shown, the caption is exported.
    description: directiveOptions.unchanged,
    label:    directiveOptions.unchanged,    // étiquette, et donc numérotation
    name:     directiveOptions.unchanged,    // alias de label
  };

  run(data) {
    const unknown = Object.keys(data.options ?? {}).filter((name) => !(name in this.option_spec));
    if (unknown.length) throw new Error(`Unknown option${unknown.length > 1 ? "s" : ""}: ${unknown.join(", ")}`);
    const code     = (data.body ?? "").trim();
    const linenos  = optionIsOn(data.options?.linenos);
    const pkgStr   = data.options?.packages ?? "";
    const packages = pkgStr ? pkgStr.split(",").map((s) => s.trim()).filter(Boolean) : [];

    const hash    = new IMurMurHash(code, 42).result().toString(16);
    const id      = `code-cell-${hash}`;
    const encoded = _encodeCode(code);

    // Same attributes as the fence form in markdownPyodide.js: the cell has to
    // know which Python namespace it belongs to, whichever syntax wrote it.
    const label    = String(data.options?.label ?? data.options?.name ?? "").trim();
    const env = this.state?.env ?? {};
    // The number is not computed here: it comes from the scan, the only pass
    // that knows reading order, includes and the numbering settings. The same
    // road the admonitions take, a few hundred lines up.
    const absoluteLine = data.map ? data.map[0] + (env.startLine ?? 0) - (env.chunkId ? 1 : 0) : null;
    const scanned = absoluteLine != null ? env.refMap?.byLine?.get(absoluteLine) : null;
    const html =
      // The anchor a reference lands on is set inside the cell, on the element
      // the runner builds; see `_syncCaption`. It cannot be a tag of its own
      // here: the source map injects `data-line-id` into the *first* tag of a
      // block, an anchor placed before the host took it, and the cell -- left
      // without a source line -- vanished from the inline projection, which
      // knows a block only by its line.
      `<div id="${id}" class="code-cell-host" ` +
      `data-code="${encoded}" ` +
      `data-packages='${JSON.stringify(packages)}' ` +
      `data-figwidth="${escapeHtml(String(data.options?.figwidth ?? "").trim())}" ` +
      `data-params="${escapeHtml(String(data.options?.params ?? "").trim())}" ` +
      `data-tags="${escapeHtml(String(data.options?.tags ?? "").trim())}" ` +
      `data-align="${escapeHtml(String(data.options?.align ?? "").trim())}" ` +
      `data-caption="${escapeHtml(String(data.options?.caption ?? "").trim())}" ` +
      `data-description="${escapeHtml(String(data.options?.description ?? "").trim())}" ` +
      `data-number="${scanned?.number ?? ""}" ` +
      `data-number-label="${escapeHtml(displayLabel(this.state, "code-cell", "code"))}" ` +
      `data-label="${escapeHtml(label)}" ` +
      `data-python-space="${env.pythonSpace ?? "shared"}" ` +
      `data-python-space-label="${env.pythonSpaceLabel ?? "shared"}" ` +
      `data-fold="${foldAttr(data.options)}" ` +
      `data-linenos="${linenos}">` +
      `</div>\n`;

    const token = this.createToken("html_block", "", 0, {
      map: data.map,
      block: true,
    });
    token.content = html;
    return [token];
  }
}

/**
 * `{quiz}` -- a labquiz quiz, shown by a button.
 *
 *     :::{quiz} quz quiz7
 *     :::
 *
 * The first argument is the QuizLab instance, the second the key of the quiz
 * in its bank. The instance is named rather than assumed: it is an object the
 * document itself built in an earlier cell, under whatever name its author
 * chose. A single argument means the instance is called `quiz`.
 *
 * What it produces is an ordinary code-cell host running `<obj>.show('<key>')`
 * -- not a rendering path of its own. A quiz is a live widget, so it needs a
 * host that survives the re-render of its chunk, an output area the labquiz
 * shim can draw into, and a place in the kernel: everything a cell already is.
 * `data-chrome="bare"` only changes how that cell is dressed -- no toolbar,
 * code folded away, one button -- and the code stays visible to whoever
 * unfolds it, which is why it is written plainly rather than wrapped in a
 * try/except nobody asked for.
 */
class QuizDirective extends Directive {
  required_arguments = 1;
  optional_arguments = 1;
  final_argument_whitespace = false;
  has_content = false;
  option_spec = {
    label:   directiveOptions.unchanged,
    name:    directiveOptions.unchanged,
    caption: directiveOptions.unchanged,
    // The same separation as on a code cell: shown in the toolbar, unknown to
    // mystmd, and therefore outside its figure numbering.
    description: directiveOptions.unchanged,
    // What the button says. "Quiz" unless the document prefers otherwise.
    button:  directiveOptions.unchanged,
    // Put the output in a <details>, open, so a quiz that has been done can be
    // folded away. `unchanged` rather than `flag` so the summary can be given
    // along with it: `:dropdown: Questions`. Present and empty is still on,
    // which is why the host carries "1" rather than the value itself.
    dropdown: directiveOptions.unchanged,
  };

  run(data) {
    // Rejoined and re-split rather than read positionally: how a directive
    // parser divides its argument line is its own business, and one that has
    // changed before.
    const args = (data.args ?? []).join(" ").trim().split(/\s+/).filter(Boolean);
    const [obj, key] = args.length > 1 ? args : ["quiz", args[0] ?? ""];
    const code = `${obj}.show('${String(key).replace(/\\/g, "\\\\").replace(/'/g, "\\'")}')`;

    const hash    = new IMurMurHash(code, 42).result().toString(16);
    const id      = `code-cell-${hash}`;
    const encoded = _encodeCode(code);

    const env = this.state?.env ?? {};
    const html =
      `<div id="${id}" class="code-cell-host" ` +
      `data-code="${encoded}" ` +
      `data-packages='[]' ` +
      `data-chrome="bare" ` +
      `data-chrome-label="${escapeHtml(String(data.options?.button ?? "Quiz").trim())}" ` +
      `data-dropdown="${data.options?.dropdown !== undefined ? "1" : ""}" ` +
      `data-dropdown-label="${escapeHtml(String(data.options?.dropdown ?? "").trim())}" ` +
      `data-caption="${escapeHtml(String(data.options?.caption ?? "").trim())}" ` +
      `data-description="${escapeHtml(String(data.options?.description ?? "").trim())}" ` +
      `data-label="${escapeHtml(String(data.options?.label ?? data.options?.name ?? "").trim())}" ` +
      `data-python-space="${env.pythonSpace ?? "shared"}" ` +
      `data-python-space-label="${env.pythonSpaceLabel ?? "shared"}" ` +
      `data-linenos="false">` +
      `</div>\n`;

    const token = this.createToken("html_block", "", 0, { map: data.map, block: true });
    token.content = html;
    return [token];
  }
}

/**
 * `{clear}` -- end the wrapping here, as `\wrapstuffclear` does in LaTeX.
 *
 * A float is contained by the chunk that holds it, so wrapping already stops at
 * the next heading. This is for the other case: stopping it in the middle of a
 * section, where the text that follows should start below the figure rather
 * than beside it.
 *
 * An empty `div` carrying a class, because that is the one thing that travels
 * everywhere: the preview styles it, mystmd keeps a div and its class for the
 * site, and the LaTeX writer walks a div and emits its children -- so the
 * plugin adds a raw node beside it for that chain. See `float-lists.mjs`.
 */
class ClearDirective extends Directive {
  required_arguments = 0;
  optional_arguments = 0;
  has_content = false;
  option_spec = {};

  run(data) {
    const token = this.createToken("html_block", "", 0, { map: data.map, block: true });
    token.content = `<div class="float-clear"></div>\n`;
    return [token];
  }
}

/**
 * `{raw}` — a block handed to one output format verbatim.
 *
 * Without this it falls to markdown-it-docutils' unhandled branch and is shown
 * in the grey "unknown directive" frame, which says the opposite of the truth:
 * mystmd handles it perfectly, passing its content untouched to the format
 * named and ignoring it everywhere else. The author sees an error where there
 * is none.
 *
 * What is shown is therefore not a rendering of the content — by definition it
 * only means something to its target — but the content as it stands, framed and
 * labelled with the target it is destined for. The target comes from the
 * argument (`{raw} latex`) or from `:format:`, the two forms MyST accepts.
 *
 * This changes the preview and nothing else: the `.tex` post-processing counts
 * the `\begin{framed}` written by hand inside these blocks, and it reads the
 * source text rather than the DOM.
 */
class RawDirective extends Directive {
  required_arguments = 0;
  optional_arguments = 1;
  final_argument_whitespace = false;
  has_content = true;
  option_spec = {
    format: directiveOptions.unchanged,
  };

  run(data) {
    const target = String(data.args?.[0] ?? data.options?.format ?? "").trim();
    const body = data.body ?? "";

    const html =
      `<aside class="directive-raw">` +
      `<header><mark>raw</mark>${target ? `<code>${escapeHtml(target)}</code>` : ""}</header>` +
      `<pre><code>${escapeHtml(body.replace(/\n+$/, ""))}</code></pre>` +
      `</aside>\n`;

    const token = this.createToken("html_block", "", 0, { map: data.map, block: true });
    token.content = html;
    return [token];
  }
}

export const rawDirectives = {
  raw: RawDirective,
};

export { indexDirectives } from "./markdownIndex.js";
export { floatListDirectives } from "./markdownFigureLists.js";

export const codeDirectives = {
  "code-cell": CodeCellDirective,
  "quiz": QuizDirective,
  "float-clear": ClearDirective,
  // `clear` is accepted too, but `float-clear` is the name: it says what is
  // being cleared, in a document where the word alone could mean anything.
  "clear": ClearDirective,
};
