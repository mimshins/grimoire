/**
 * Renders `mermaid` figures in the browser with the site's tokens, and again
 * when the theme changes. Mermaid is self-hosted and loaded only on pages that
 * have a diagram; without JavaScript the diagram source stays readable.
 */
import type { Mermaid } from "mermaid";

const { default: mermaid }: { default: Mermaid } = await import(
  new URL(document.body.dataset.mermaid!, location.href).href
);

const diagrams = [
  ...document.querySelectorAll<HTMLElement>("pre[data-diagram]"),
];
for (const diagram of diagrams) diagram.dataset.source = diagram.textContent;

/** Resolves a color token to hex — Mermaid derives shades from real colors. */
function token(name: string) {
  const probe = document.createElement("span");
  probe.style.color = `var(${name})`;
  document.body.append(probe);
  const canvas = document.createElement("canvas").getContext("2d")!;
  canvas.fillStyle = getComputedStyle(probe).color;
  probe.remove();
  return canvas.fillStyle;
}

function configure() {
  const text = token("--text");
  const line = token("--muted");
  const well = token("--well");
  const node = token("--surface-2");
  const edge = token("--accent");
  const border = token("--border-strong");
  const font = getComputedStyle(document.documentElement)
    .getPropertyValue("--font-mono")
    .trim();
  mermaid.initialize({
    startOnLoad: false,
    securityLevel: "strict",
    theme: "base",
    fontFamily: font,
    // Sequence diagrams size their boxes by measuring text in these fonts, not
    // the theme's: left at their defaults, a mono label overflows its box. A
    // note across two participants is not widened: break it with <br/>.
    sequence: {
      actorFontFamily: font,
      actorFontSize: 16,
      noteFontFamily: font,
      noteFontSize: 16,
      messageFontFamily: font,
      messageFontSize: 16,
    },
    themeVariables: {
      fontSize: "13px",
      background: well,
      primaryColor: node,
      primaryTextColor: text,
      primaryBorderColor: edge,
      secondaryColor: node,
      secondaryTextColor: text,
      secondaryBorderColor: border,
      tertiaryColor: well,
      tertiaryTextColor: text,
      tertiaryBorderColor: border,
      lineColor: line,
      textColor: text,
      mainBkg: node,
      nodeBorder: edge,
      rowOdd: well,
      rowEven: node,
      clusterBkg: well,
      clusterBorder: border,
      edgeLabelBackground: well,
      actorBkg: node,
      actorBorder: edge,
      actorTextColor: text,
      actorLineColor: border,
      signalColor: line,
      signalTextColor: text,
      labelBoxBkgColor: node,
      labelBoxBorderColor: border,
      labelTextColor: text,
      loopTextColor: text,
      noteBkgColor: well,
      noteBorderColor: token("--attention"),
      noteTextColor: text,
      activationBkgColor: node,
      activationBorderColor: edge,
      sequenceNumberColor: well,
    },
  });
}

let run = 0;

async function render() {
  const current = ++run;
  configure();
  const dark = matchMedia("(prefers-color-scheme: dark)").matches;
  const theme =
    document.documentElement.dataset.theme ?? (dark ? "dark" : "light");
  for (const [index, diagram] of diagrams.entries()) {
    try {
      const { svg } = await mermaid.render(
        `diagram-${current}-${index}`,
        diagram.dataset.source!,
      );
      if (current !== run) return;
      diagram.innerHTML = svg;
      diagram.dataset.rendered = theme;
    } catch (error) {
      console.error("diagram failed to render", error);
    }
  }
}

document.addEventListener("grimoire:theme", render);
await document.fonts.ready;
render();
