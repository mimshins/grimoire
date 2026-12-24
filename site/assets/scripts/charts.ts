/**
 * The hover and keyboard layer for build-time charts (docs/figures.md). A
 * tooltip enhances and never gates: every value it shows is also in the chart's
 * table view. Labels are untrusted data, so they only ever go through
 * `textContent`.
 */
const tip = document.createElement("div");
tip.className = "chart-tip";
tip.setAttribute("role", "status");
tip.hidden = true;
document.body.append(tip);

type Row = { value: string; color: string; name?: string };

function show(title: string, rows: Row[], x: number, y: number) {
  const heading = document.createElement("div");
  heading.className = "chart-tip__title";
  heading.textContent = title;
  tip.replaceChildren(
    heading,
    ...rows.map(row => {
      const line = document.createElement("div");
      line.className = "chart-tip__row";
      if (row.color) {
        const key = document.createElement("span");
        key.className = "chart-tip__key";
        key.style.setProperty("--c", row.color);
        line.append(key);
      }
      const value = document.createElement("strong");
      value.textContent = row.value;
      line.append(value);
      if (row.name) line.append(document.createTextNode(row.name));
      return line;
    }),
  );
  const host = document.fullscreenElement ?? document.body;
  if (tip.parentNode !== host) host.append(tip);
  tip.hidden = false;
  const box = tip.getBoundingClientRect();
  const left = Math.min(x + 14, innerWidth - box.width - 8);
  const top = y - box.height - 12 < 8 ? y + 18 : y - box.height - 12;
  tip.style.left = `${Math.max(8, left)}px`;
  tip.style.top = `${top}px`;
}

const hide = () => (tip.hidden = true);

type LineData = {
  labels: string[];
  series: { name: string; color: string; values: string[] }[];
};

for (const bar of document.querySelectorAll<HTMLElement>(".bars__track")) {
  const reveal = (x: number, y: number) =>
    show(
      bar.dataset.tipLabel!,
      [
        {
          value: bar.dataset.tipValue!,
          color: bar.style.getPropertyValue("--c"),
        },
      ],
      x,
      y,
    );
  bar.addEventListener("pointermove", event =>
    reveal(event.clientX, event.clientY),
  );
  bar.addEventListener("pointerleave", hide);
  bar.addEventListener("focus", () => {
    const box = bar.getBoundingClientRect();
    reveal(box.right, box.top);
  });
  bar.addEventListener("blur", hide);
}

for (const chart of document.querySelectorAll("[data-lines]")) {
  const plot = chart.querySelector<HTMLElement>(".lines__plot")!;
  const cross = chart.querySelector<HTMLElement>(".lines__cross")!;
  const data: LineData = JSON.parse(chart.querySelector("script")!.textContent);
  const last = data.labels.length - 1;
  let index = last;

  const reveal = (next: number, y?: number) => {
    index = Math.max(0, Math.min(last, next));
    const box = plot.getBoundingClientRect();
    cross.style.setProperty("--x", `${(index / last) * 100}%`);
    cross.hidden = false;
    show(
      data.labels[index],
      data.series.map(series => ({
        name: series.name,
        value: series.values[index],
        color: series.color,
      })),
      box.left + (index / last) * box.width,
      y ?? box.top + box.height / 3,
    );
  };
  const conceal = () => {
    cross.hidden = true;
    hide();
  };

  plot.addEventListener("pointermove", event => {
    const box = plot.getBoundingClientRect();
    reveal(
      Math.round(((event.clientX - box.left) / box.width) * last),
      event.clientY,
    );
  });
  plot.addEventListener("pointerleave", conceal);
  plot.addEventListener("focus", () => reveal(index));
  plot.addEventListener("blur", conceal);
  plot.addEventListener("keydown", event => {
    const step = ({ ArrowLeft: -1, ArrowRight: 1 } as Record<string, number>)[
      event.key
    ];
    if (event.key === "Home") reveal(0);
    else if (event.key === "End") reveal(last);
    else if (step) reveal(index + step);
    else return;
    event.preventDefault();
  });
}

addEventListener("scroll", hide, { passive: true });
