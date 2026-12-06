import { createRequire } from "module";
const require = createRequire(import.meta.url);
const markdownIt = require("markdown-it");
const docutils = require("markdown-it-docutils");
const { directivesDefault, Directive } = docutils;
const markdownitDocutils = docutils.default ?? docutils;
const { default: directiveOptionYaml, repairDirectiveOptions } = await import("./src/markdown/directiveOptionYaml.js");
const { colonFencedBlocks } = await import("./src/markdown/markdownFence.js");

// Stand-ins for the project's own grid directives: what matters here is that
// the name is registered, since an unregistered directive is never parsed at
// all and the library's option scan -- the thing under test -- never runs.
class Grid extends Directive {
  required_arguments = 0;
  optional_arguments = 1;
  final_argument_whitespace = true;
  has_content = true;
  option_spec = { gutter: String };
  run(data) {
    return this.nestedParse(data.body, data.bodyMap[0]);
  }
}
const grids = { grid: Grid, "grid-item": Grid };

const DOC = `::::{grid} 2
:gutter: 3
:::{grid-item}
\`\`\`{figure} figs/a.png
:width: 80%
Une légende.
\`\`\`
:::
:::{grid-item}
Du texte.
:::
::::

:::{note}
Une note ordinaire.
:::

:::{figure} figs/b.png
:width: 50%
Une autre légende : avec deux-points.
:::
`;

const render = (withFix) => {
  const md = markdownIt({ html: true }).use(colonFencedBlocks).use(markdownitDocutils, { directives: { ...directivesDefault, ...grids } });
  if (withFix) md.use(directiveOptionYaml);
  return md.render(DOC);
};
for (const fix of [false, true]) {
  const html = render(fix);
  const errors = html.match(/directive-error[\s\S]*?<\/aside>/g) || [];
  console.log((fix ? "avec le correctif " : "sans le correctif ") +
    "-> erreurs : " + errors.length +
    " | figures : " + (html.match(/<figure/g) || []).length +
    " | admonitions : " + (html.match(/class="admonition/g) || []).length);
  if (errors.length) console.log("    " + errors[0].split("\n").slice(0, 3).join(" / ").slice(0, 160));
}
const fixed = repairDirectiveOptions(DOC);
console.log("\nlignes 1-4 apres reparation :");
fixed.split("\n").slice(0, 4).forEach((l, i) => console.log(String(i + 1).padStart(2) + "|" + l));
console.log("nombre de lignes inchange :", fixed.split("\n").length === DOC.split("\n").length);
