/**
 * Renders `mermaid` figures in the browser with the site's tokens, and again
 * when the theme or the window's width changes. A diagram whose text would
 * shrink too far to read is drawn again in a compact layout. Mermaid is self-hosted and loaded only on pages that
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

/** Below this many pixels, a diagram's text gets the compact layout. */
const READABLE = 10.5;
const FONT = 13;
const SEQUENCE_FONT = 16;
const LANE_GAP = 5;

type Layout = { source: string; compact: boolean; lane?: number };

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

function configure({ compact, lane }: Layout) {
  const text = token("--text");
  const line = token("--muted");
  const well = token("--well");
  const node = token("--surface-2");
  const edge = token("--accent");
  const border = token("--border-strong");
  const font = getComputedStyle(document.documentElement)
    .getPropertyValue("--font-mono")
    .trim();
  const sequenceFont = compact ? FONT : SEQUENCE_FONT;
  const boxes = compact && {
    nodeSpacing: 8,
    rankSpacing: 26,
    padding: 6,
    diagramPadding: 1,
    minNodeWidth: 0,
    wrappingWidth: 80,
  };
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
      actorFontSize: sequenceFont,
      noteFontFamily: font,
      noteFontSize: sequenceFont,
      messageFontFamily: font,
      messageFontSize: sequenceFont,
      ...(compact && {
        width: lane,
        actorMargin: LANE_GAP,
        diagramMarginX: 1,
        noteMargin: 5,
        messageMargin: 30,
        wrap: true,
        wrapPadding: 3,
      }),
    },
    ...(boxes && {
      flowchart: boxes,
      state: boxes,
      er: { ...boxes, minEntityWidth: 60 },
    }),
    themeVariables: {
      fontSize: `${FONT}px`,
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

/** The room a diagram has inside its well, whatever its zoom. */
function room(diagram: HTMLElement) {
  const well = diagram.parentElement!;
  const { paddingLeft, paddingRight } = getComputedStyle(well);
  return well.clientWidth - parseFloat(paddingLeft) - parseFloat(paddingRight);
}

/** The first layout with readable text, or the one with the largest text. */
async function draw(id: string, source: string, width: number) {
  const sequence = /^\s*sequenceDiagram/m.test(source);
  let best = { svg: "", size: -Infinity };
  const attempt = async (layout: Layout) => {
    configure(layout);
    const { svg } = await mermaid.render(id, layout.source);
    const [, drawn] = /viewBox="\S+ \S+ (\S+)/.exec(svg)!;
    const font = sequence && !layout.compact ? SEQUENCE_FONT : FONT;
    const size = font * Math.min(1, width / Number(drawn));
    if (size > best.size) best = { svg, size };
    return size >= READABLE;
  };

  if (await attempt({ source, compact: false })) return best.svg;
  if (sequence) {
    const lanes = best.svg.split('class="actor-line"').length - 1;
    const widest = (width * FONT) / READABLE / lanes - LANE_GAP;
    await attempt({ source, compact: true, lane: Math.floor(widest) });
    return best.svg;
  }
  const turned = source.replace(
    /^(\s*(?:flowchart|graph|direction)\s+)(?:LR|RL)\b/m,
    "$1TB",
  );
  for (const each of new Set([source, turned])) {
    if (await attempt({ source: each, compact: true })) break;
  }
  return best.svg;
}

let run = 0;
let queue = Promise.resolve();

async function render() {
  const current = run;
  const dark = matchMedia("(prefers-color-scheme: dark)").matches;
  const theme =
    document.documentElement.dataset.theme ?? (dark ? "dark" : "light");
  for (const [index, diagram] of diagrams.entries()) {
    try {
      const svg = await draw(
        `diagram-${current}-${index}`,
        diagram.dataset.source!,
        room(diagram),
      );
      if (current !== run) return;
      diagram.innerHTML = svg;
      diagram.dataset.rendered = theme;
    } catch (error) {
      console.error("diagram failed to render", error);
    }
  }
}

/** Mermaid's settings are global, so one pass ends before the next begins. */
function redraw() {
  run++;
  queue = queue.then(render);
}

document.addEventListener("grimoire:theme", redraw);

let shown = innerWidth;
let settle = 0;
addEventListener("resize", () => {
  clearTimeout(settle);
  settle = window.setTimeout(() => {
    if (innerWidth === shown || document.fullscreenElement) return;
    shown = innerWidth;
    redraw();
  }, 200);
});

await document.fonts.ready;
redraw();
