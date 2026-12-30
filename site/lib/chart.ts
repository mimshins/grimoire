/**
 * Renders a `chart` fenced block (a YAML spec) to static HTML at build time.
 * The contract and the design rules are in `docs/figures.md`.
 *
 * Text is always HTML, positions are percentages, and the only SVG is the line
 * layer, so a chart reflows with the page and needs no client-side measuring.
 * `site/assets/scripts/charts.ts` adds the hover and keyboard layer.
 */
import { parse as parseYaml } from "yaml";

import { escapeHtml } from "./urls.ts";

export type ChartSpec = {
  type: "bar" | "line";
  title: string;
  subtitle?: string;
  source: string;
  labels: (string | number)[];
  series: { name: string; values: number[] }[];
  highlight?: string;
  unit?: string;
  xLabel?: string;
  yLabel?: string;
  zero?: boolean;
};
type Scale = { min: number; max: number; ticks: number[] };
type Format = (value: number) => string;
type AxisFormat = (tick: number, scale: Scale) => string;

export const CHART_TYPES = ["bar", "line"];
export const MAX_SERIES = 5;
const PLOT_HEIGHT = 260;
const LABEL_CLEARANCE = 18;

/** Parses and validates a chart spec; returns `{ spec, errors }`. */
export function parseChartSpec(source: string): {
  spec: ChartSpec | null;
  errors: string[];
} {
  const errors: string[] = [];
  let spec;
  try {
    spec = parseYaml(source);
  } catch (error) {
    return {
      spec: null,
      errors: [`invalid YAML: ${(error as Error).message}`],
    };
  }
  if (!spec || typeof spec !== "object" || Array.isArray(spec)) {
    return { spec: null, errors: ["the spec must be a YAML mapping"] };
  }
  if (!CHART_TYPES.includes(spec.type)) {
    errors.push(`type must be one of: ${CHART_TYPES.join(", ")}`);
  }
  if (typeof spec.title !== "string" || !spec.title.trim()) {
    errors.push("title is required");
  }
  if (typeof spec.source !== "string" || !spec.source.trim()) {
    errors.push("source is required (a citation or the script that made it)");
  }
  const labels = spec.labels;
  if (!Array.isArray(labels) || labels.length === 0) {
    errors.push("labels must be a non-empty list");
  }
  const series = spec.series;
  if (!Array.isArray(series) || series.length === 0) {
    errors.push("series must be a non-empty list");
  } else {
    if (series.length > MAX_SERIES) {
      errors.push(`at most ${MAX_SERIES} series; fold the tail into "Other"`);
    }
    (series as (Partial<ChartSpec["series"][number]> | null)[]).forEach(
      (item, index) => {
        const where = `series[${index}]`;
        if (!item || typeof item.name !== "string" || !item.name.trim()) {
          errors.push(`${where}.name is required`);
        }
        if (!item || !Array.isArray(item.values)) {
          errors.push(`${where}.values must be a list`);
          return;
        }
        if (Array.isArray(labels) && item.values.length !== labels.length) {
          errors.push(`${where}.values must have one value per label`);
        }
        if (
          item.values.some(v => typeof v !== "number" || !Number.isFinite(v))
        ) {
          errors.push(`${where}.values must all be finite numbers`);
        } else if (spec.type === "bar" && item.values.some(v => v < 0)) {
          errors.push(`${where}.values: bars need non-negative values`);
        }
      },
    );
  }
  if (spec.type === "line" && Array.isArray(labels) && labels.length < 2) {
    errors.push("a line needs at least two labels");
  }
  if (spec.highlight !== undefined && Array.isArray(series)) {
    if (!series.some(item => item?.name === spec.highlight)) {
      errors.push("highlight must name one of the series");
    }
  }
  return { spec: errors.length ? null : spec, errors };
}

/** A zero-based or data-hugging scale with round tick values. */
export function niceScale(
  min: number,
  max: number,
  { zero = true, target = 5 } = {},
): Scale {
  let lo = zero ? Math.min(0, min) : min;
  let hi = zero ? Math.max(0, max) : max;
  if (lo === hi) {
    hi = lo === 0 ? 1 : lo + Math.abs(lo);
  }
  const rough = (hi - lo) / target;
  const magnitude = 10 ** Math.floor(Math.log10(rough));
  const residual = rough / magnitude;
  const factor = residual >= 5 ? 10 : residual >= 2 ? 5 : residual >= 1 ? 2 : 1;
  const step = factor * magnitude;
  lo = Math.floor(lo / step + 1e-9) * step;
  hi = Math.ceil(hi / step - 1e-9) * step;
  const ticks: number[] = [];
  for (let i = 0; lo + i * step <= hi + step * 1e-6; i++) {
    ticks.push(Number((lo + i * step).toPrecision(12)));
  }
  return { min: lo, max: hi, ticks };
}

const full = new Intl.NumberFormat("en-US", { maximumFractionDigits: 2 });
const compact = new Intl.NumberFormat("en-US", {
  notation: "compact",
  maximumFractionDigits: 1,
});

/** Formats a value; `compactFrom` switches a whole axis to compact notation. */
export function formatValue(
  value: number,
  { unit = "", useCompact = false } = {},
) {
  const text = useCompact ? compact.format(value) : full.format(value);
  if (!unit) return text;
  return unit === "%" ? `${text}%` : `${text} ${unit}`;
}

const pct = (value: number) => `${Number(value.toFixed(3))}%`;
const slot = (index: number) => `var(--series-${index + 1})`;

function seriesColor(spec: ChartSpec, index: number) {
  if (spec.highlight === undefined) return slot(index);
  return spec.series[index].name === spec.highlight
    ? "var(--series-1)"
    : "var(--series-muted)";
}

function legend(spec: ChartSpec, shape: "rect" | "line") {
  if (spec.series.length < 2) return "";
  const items = spec.series
    .map(
      (item, index) =>
        `<li><span class="chart__key chart__key--${shape}" style="--c: ${seriesColor(spec, index)}"></span>${escapeHtml(item.name)}</li>`,
    )
    .join("");
  return `<ul class="chart__legend" aria-label="Series">${items}</ul>`;
}

function dataTable(spec: ChartSpec, format: Format) {
  const head = spec.series
    .map(item => `<th scope="col">${escapeHtml(item.name)}</th>`)
    .join("");
  const rows = spec.labels
    .map((label, row) => {
      const cells = spec.series
        .map(item => `<td>${escapeHtml(format(item.values[row]))}</td>`)
        .join("");
      return `<tr><th scope="row">${escapeHtml(label)}</th>${cells}</tr>`;
    })
    .join("");
  const corner = escapeHtml(spec.xLabel ?? "");
  return `<details class="chart__table"><summary>View the data as a table</summary><div class="table-wrap" tabindex="0"><table><thead><tr><th scope="col">${corner}</th>${head}</tr></thead><tbody>${rows}</tbody></table></div></details>`;
}

function renderBars(spec: ChartSpec, format: Format, axisFormat: AxisFormat) {
  const all = spec.series.flatMap(item => item.values);
  const scale = niceScale(0, Math.max(...all), { zero: true });
  const position = (value: number) =>
    ((value - scale.min) / (scale.max - scale.min)) * 100;
  const barCount = all.length;
  const showValues = barCount <= 12;
  const valueSpace = showValues
    ? Math.max(...all.map(value => format(value).length)) + 2
    : 1;

  const groups = spec.labels
    .map((label, row) => {
      const tracks = spec.series
        .map((item, index) => {
          const value = item.values[row];
          const text = format(value);
          const tip =
            spec.series.length > 1 ? `${label} · ${item.name}` : String(label);
          const valueLabel = showValues
            ? `<span class="bars__value" aria-hidden="true">${escapeHtml(text)}</span>`
            : "";
          return `<div class="bars__track" style="--p: ${pct(position(value))}; --c: ${seriesColor(spec, index)}" tabindex="0" role="img" aria-label="${escapeHtml(`${tip}: ${text}`)}" data-tip-label="${escapeHtml(tip)}" data-tip-value="${escapeHtml(text)}"><span class="bars__cells"><span class="bars__bar"></span></span>${valueLabel}</div>`;
        })
        .join("");
      return `<div class="bars__label" style="grid-row: ${row + 1}">${escapeHtml(label)}</div><div class="bars__tracks" style="grid-row: ${row + 1}">${tracks}</div>`;
    })
    .join("");

  const axis = scale.ticks
    .map(
      tick =>
        `<span style="--p: ${pct(position(tick))}">${escapeHtml(axisFormat(tick, scale))}</span>`,
    )
    .join("");
  const axisLabel = spec.yLabel
    ? `<div class="bars__axis-label" style="grid-row: ${spec.labels.length + 2}">${escapeHtml(spec.yLabel)}</div>`
    : "";

  return `<div class="bars" style="--value-space: ${valueSpace}ch; --rows: ${spec.labels.length}">${groups}<div class="bars__axis" style="grid-row: ${spec.labels.length + 1}" aria-hidden="true">${axis}</div>${axisLabel}</div>`;
}

function renderLines(spec: ChartSpec, format: Format, axisFormat: AxisFormat) {
  const all = spec.series.flatMap(item => item.values);
  const scale = niceScale(Math.min(...all), Math.max(...all), {
    zero: spec.zero !== false,
  });
  const count = spec.labels.length;
  const x = (index: number) => (index / (count - 1)) * 100;
  const y = (value: number) =>
    ((value - scale.min) / (scale.max - scale.min)) * 100;

  const grid = scale.ticks
    .map(tick => `<span style="--p: ${pct(y(tick))}"></span>`)
    .join("");
  const yAxis = scale.ticks
    .map(
      tick =>
        `<span style="--p: ${pct(y(tick))}">${escapeHtml(axisFormat(tick, scale))}</span>`,
    )
    .join("");
  const paths = spec.series
    .map((item, index) => {
      const points = item.values
        .map(
          (value, i) =>
            `${Number(x(i).toFixed(3))},${Number((100 - y(value)).toFixed(3))}`,
        )
        .join(" ");
      return `<polyline points="${points}" style="stroke: ${seriesColor(spec, index)}" />`;
    })
    .join("");
  const showAllDots = count <= 12;
  const dots = spec.series
    .map((item, index) =>
      item.values
        .map((value, i) =>
          showAllDots || i === count - 1
            ? `<span class="lines__dot" style="--x: ${pct(x(i))}; --p: ${pct(y(value))}; --c: ${seriesColor(spec, index)}"></span>`
            : "",
        )
        .join(""),
    )
    .join("");

  const ends = spec.series.map((item, index) => ({
    name: item.name,
    index,
    at: y(item.values[count - 1]),
  }));
  const sorted = [...ends].toSorted((a, b) => a.at - b.at);
  const collides = sorted.some(
    (end, i) =>
      i > 0 &&
      ((end.at - sorted[i - 1].at) / 100) * PLOT_HEIGHT < LABEL_CLEARANCE,
  );
  const direct = spec.series.length > 1 && spec.series.length <= 4 && !collides;
  const endLabels = direct
    ? ends
        .map(
          end =>
            `<span style="--p: ${pct(end.at)}">${escapeHtml(end.name)}</span>`,
        )
        .join("")
    : "";
  const endWidth = direct
    ? Math.max(...ends.map(end => end.name.length)) + 2
    : 0;

  const every = Math.ceil(count / 8);
  const xAxis = spec.labels
    .map((label, i) =>
      // The last label wins over a regular one that would touch it.
      i === count - 1 || (i % every === 0 && count - 1 - i > every / 2)
        ? `<span style="--x: ${pct(x(i))}">${escapeHtml(label)}</span>`
        : "",
    )
    .join("");
  const xLabel = spec.xLabel
    ? `<div class="lines__x-label">${escapeHtml(spec.xLabel)}</div>`
    : "";
  const yLabel = spec.yLabel
    ? `<div class="lines__y-label">${escapeHtml(spec.yLabel)}</div>`
    : "";

  const data = {
    labels: spec.labels.map(String),
    series: spec.series.map((item, index) => ({
      name: item.name,
      color: seriesColor(spec, index),
      values: item.values.map(value => format(value)),
    })),
  };
  const json = JSON.stringify(data).replace(/</g, "\\u003c");
  const summary = `${spec.title}. Line chart with ${spec.series.length} series over ${count} points; use the arrow keys to read values.`;

  return `${yLabel}<div class="lines" style="--plot-height: ${PLOT_HEIGHT}px; --end-space: ${endWidth}ch" data-lines><div class="lines__y" aria-hidden="true">${yAxis}</div><div class="lines__plot" tabindex="0" role="img" aria-label="${escapeHtml(summary)}"><div class="lines__grid" aria-hidden="true">${grid}</div><svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">${paths}</svg>${dots}<span class="lines__cross" hidden></span></div><div class="lines__ends" aria-hidden="true">${endLabels}</div><div class="lines__x" aria-hidden="true">${xAxis}</div><script type="application/json">${json}</script></div>${xLabel}`;
}

/**
 * The chart's inner HTML, without the wrapper and the source line (the Markdown
 * pipeline adds those so the source can carry links).
 */
export function renderChartParts(spec: ChartSpec) {
  const unit = spec.unit?.trim() ?? "";
  const format: Format = value => formatValue(value, { unit });
  const axisFormat: AxisFormat = (tick, scale) =>
    formatValue(tick, { unit, useCompact: scale.max >= 10000 });
  const body =
    spec.type === "bar"
      ? renderBars(spec, format, axisFormat)
      : renderLines(spec, format, axisFormat);
  const subtitle = spec.subtitle
    ? `<p class="chart__subtitle">${escapeHtml(spec.subtitle)}</p>`
    : "";
  return `<div class="chart__head"><p class="chart__title">${escapeHtml(spec.title)}</p>${subtitle}</div>${legend(spec, spec.type === "bar" ? "rect" : "line")}<div class="chart__body">${body}</div>${dataTable(spec, format)}`;
}

/** A whole chart as one HTML string, with a plain-text source line. */
export function renderChart(spec: ChartSpec) {
  return `<div class="chart chart--${spec.type}" data-chart>${renderChartParts(spec)}<p class="chart__source">Source: ${escapeHtml(spec.source)}</p></div>`;
}
