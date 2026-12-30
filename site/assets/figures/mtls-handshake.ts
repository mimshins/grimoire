/**
 * <gr-mtls-handshake> — a TLS 1.3 handshake between two services, drawn as a
 * fixed message ladder. Switch between server-only and mutual TLS, inject a
 * fault into the client's certificate, and see which checks run, where the
 * handshake stops, which alert is sent, and what identity the server ends with.
 *
 * Authoring contract for interactive figures: docs/figures.md. Every row of the
 * ladder, the certificate card, and the check list is always drawn, so the
 * figure never changes size; only text, line style, and marks change.
 */
/** Who sends a message: the client or the server. */
type From = "c" | "s";
type Mode = "server" | "mutual";
type Fault = "none" | "expired" | "untrusted" | "san" | "skew";
/** Sender, text, and whether only mutual TLS sends it. */
type Message = [From, string, boolean?];
/** Who checks, what, the faults that fail it, and the alert it sends. */
type Check = ["client" | "server", string, string?, string?];
type Handshake = {
  mutual: boolean;
  alert: string | null | undefined;
};

const ID = "spiffe://example.org/";
const MESSAGES: Message[] = [
  ["c", "ClientHello + key_share"],
  ["s", "ServerHello + key_share"],
  ["s", "{EncryptedExtensions}"],
  ["s", "{CertificateRequest}", true],
  ["s", "{Certificate} payments"],
  ["s", "{CertificateVerify}"],
  ["s", "{Finished}"],
  ["c", "{Certificate} caller", true],
  ["c", "{CertificateVerify}", true],
  ["c", "{Finished}"],
];
const CHECKS: Check[] = [
  ["client", "trusted chain and dates"],
  ["client", "SAN is .../payments"],
  ["client", "CertificateVerify"],
  ["server", "chain to a trusted CA", "untrusted", "unknown_ca"],
  ["server", "dates vs server clock", "expired skew", "certificate_expired"],
  ["server", "CertificateVerify"],
  ["server", "SAN on the allow-list", "san", "access_denied"],
];
const FAULTS: Record<Fault, [string, string]> = {
  none: ["none", "the certificate"],
  expired: ["client cert expired", "the expired certificate"],
  untrusted: ["untrusted client CA", "the untrusted CA"],
  san: ["SAN not allowed", "the reports caller"],
  skew: ["server clock 1 h slow", "the slow clock"],
};
const SAYS: Record<Fault, string> = {
  none: `Mutual TLS: each side proved it holds its key. The server checked the caller's chain, dates, and SAN, and admits ${ID}orders.`,
  expired:
    "The caller's certificate ran out at 09:50. The server stops at the date check and sends certificate_expired; no request is ever read.",
  untrusted:
    "The caller's certificate chains to a CA the server does not trust. The first server-side check fails and the server sends unknown_ca.",
  san: "Every cryptographic check passes: reports holds a genuine certificate. The allow-list names only orders and refunds, so the server sends access_denied.",
  skew: "The certificate is sound, but the server's clock reads 11:00, before its notBefore of 11:50. To the server it is not yet valid: certificate_expired.",
};

const styles = new CSSStyleSheet();
styles.replaceSync(`
  :host { display: block; font: 0.75rem/1.5 var(--font-mono); color: var(--text-2); }
  .controls { display: flex; flex-wrap: wrap; gap: 0.5rem 1rem; align-items: center; margin-bottom: 1.1rem; padding-bottom: 1rem; border-bottom: 1px solid var(--border); }
  .group { display: inline-flex; flex-wrap: wrap; gap: 0.25rem 0.75rem; }
  label { display: inline-flex; gap: 0.4rem; align-items: center; cursor: pointer; }
  input { accent-color: var(--accent); }
  input:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
  .stage { display: grid; grid-template-columns: minmax(0, 20rem) minmax(0, 1fr); gap: 1.5rem; align-items: start; }
  svg { display: block; width: 100%; height: auto; }
  .lane { stroke: var(--border-strong); stroke-width: 1; }
  .who { fill: var(--text); font: 600 10px var(--font-mono); text-anchor: middle; }
  .msg { stroke: var(--text-2); stroke-width: 1.5; }
  .msg.added { stroke: var(--accent); stroke-width: 2; }
  .msg.off { stroke: var(--border); stroke-dasharray: 3 3; }
  .msg.alert { stroke: var(--critical); stroke-width: 2; }
  .head { fill: var(--text-2); }
  .head.added { fill: var(--accent); } .head.off { fill: var(--border); } .head.alert { fill: var(--critical); }
  .label { fill: var(--text); font: 10px var(--font-mono); text-anchor: middle; }
  .label.off { fill: var(--muted); }
  .readout { margin: 0 0 1rem; min-height: 4.5em; color: var(--text); }
  h3 { margin: 0 0 0.25rem; font: 600 0.7rem var(--font-mono); text-transform: uppercase; letter-spacing: 0.06em; color: var(--muted); }
  ul, .card { list-style: none; margin: 0 0 0.7rem; padding: 0; display: grid; gap: 0.15rem; }
  li { display: grid; grid-template-columns: 8px 4ch minmax(0, 1fr); gap: 0.5rem; align-items: center; }
  li span:last-child, .card span { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .mark { width: 8px; height: 8px; box-sizing: border-box; border: 1px solid var(--border-strong); }
  .pass .mark { background: var(--accent); border-color: var(--accent); }
  .fail .mark { background: var(--critical); border-color: var(--critical); }
  .fail { color: var(--text); font-weight: 600; }
  .skip, .ask { color: var(--muted); }
  .card span { display: block; }
  .outcome { margin: 0; padding-top: 0.5rem; border-top: 1px solid var(--border); color: var(--text); min-height: 4.5em; }
  @media (max-width: 40rem) { .stage { grid-template-columns: minmax(0, 1fr); } svg { max-width: 22rem; } .readout { min-height: 7.5em; } }
  @media print { .controls { display: none; } }
`);

const TEMPLATE = `
  <div class="controls" role="group" aria-label="Figure controls">
    <span class="group" role="radiogroup" aria-label="Mode">
      <label><input type="radio" name="mode" value="server"> server-only TLS</label>
      <label><input type="radio" name="mode" value="mutual" checked> mutual TLS</label>
    </span>
    <label>fault <select aria-label="Fault to inject">${Object.entries(FAULTS)
      .map(([value, [text]]) => `<option value="${value}">${text}</option>`)
      .join("")}</select></label>
  </div>
  <p class="readout" role="status"></p>
  <div class="stage">
    <svg viewBox="0 0 340 290" role="img"></svg>
    <div>
      <h3>Caller's certificate</h3>
      <div class="card"></div>
      <h3>Client checks server</h3>
      <ul data-side="client"></ul>
      <h3>Server checks caller</h3>
      <ul data-side="server"></ul>
      <p class="outcome"></p>
    </div>
  </div>`;

class MtlsHandshake extends HTMLElement {
  declare parts: {
    svg: SVGSVGElement;
    readout: HTMLElement;
    card: HTMLElement;
    lists: NodeListOf<HTMLUListElement>;
    outcome: HTMLElement;
  };
  declare mode: Mode;
  declare fault: Fault;

  connectedCallback() {
    if (this.shadowRoot) return;
    const root = this.attachShadow({ mode: "open" });
    root.adoptedStyleSheets = [styles];
    root.innerHTML = TEMPLATE;
    const find = <T extends Element = HTMLElement>(selector: string) =>
      root.querySelector<T>(selector)!;
    this.parts = {
      svg: find<SVGSVGElement>("svg"),
      readout: find(".readout"),
      card: find(".card"),
      lists: root.querySelectorAll("ul"),
      outcome: find(".outcome"),
    };
    this.mode = "mutual";
    this.fault = "none";
    root.addEventListener("change", event => {
      if ((event.target as HTMLInputElement).name === "mode")
        this.mode = (event.target as HTMLInputElement).value as Mode;
      else this.fault = (event.target as HTMLSelectElement).value as Fault;
      this.render();
    });
    this.render();
  }

  state() {
    const mutual = this.mode === "mutual";
    let failed = -1;
    const results = CHECKS.map(([side, , trips], i) => {
      if (side === "server" && !mutual) return "ask";
      if (failed >= 0) return "skip";
      if (trips && trips.split(" ").includes(this.fault)) {
        failed = i;
        return "fail";
      }
      return "pass";
    });
    return { mutual, results, alert: failed >= 0 ? CHECKS[failed][3] : null };
  }

  ladder({ mutual, alert }: Handshake) {
    const caller = this.fault === "san" ? "reports" : "orders";
    const row = (i: number, from: From, text: string, kind: string) => {
      const y = 44 + i * 23;
      const [x1, x2] = from === "c" ? [40, 294] : [300, 46];
      const tip =
        from === "c"
          ? `${x2 + 6},${y} ${x2},${y - 4} ${x2},${y + 4}`
          : `${x2 - 6},${y} ${x2},${y - 4} ${x2},${y + 4}`;
      return `<text class="label ${kind}" x="170" y="${y - 5}">${text}</text><line class="msg ${kind}" x1="${x1}" y1="${y}" x2="${x2}" y2="${y}"/><polygon class="head ${kind}" points="${tip}"/>`;
    };
    const rows = MESSAGES.map(([from, text, added], i) => {
      const label = text.replace("caller", caller);
      if (added && !mutual) return row(i, from, `${label}: not sent`, "off");
      return row(i, from, label, added ? "added" : "");
    });
    const back = `<polygon class="head" points="40,274 46,270 46,278"/>`;
    const last = alert
      ? row(10, "s", `alert: ${alert}`, "alert")
      : row(10, "c", "[application data]", "") + back;
    return `<line class="lane" x1="40" y1="24" x2="40" y2="286"/><line class="lane" x1="300" y1="24" x2="300" y2="286"/><text class="who" x="40" y="14">${caller}</text><text class="who" x="300" y="14">payments</text>${rows.join("")}${last}`;
  }

  render() {
    const { svg, readout, card, lists, outcome } = this.parts;
    const current = this.state();
    const { mutual, results, alert } = current;
    const caller = this.fault === "san" ? "reports" : "orders";
    svg.innerHTML = this.ladder(current);
    svg.setAttribute(
      "aria-label",
      `${mutual ? "Mutual" : "Server-only"} TLS 1.3 handshake from ${caller} to payments, ${alert ? `ending in alert ${alert}` : "ending in application data"}.`,
    );
    const lines = [
      `SAN     ${ID}${caller}`,
      `issuer  ${this.fault === "untrusted" ? "sandbox CA (untrusted)" : "example.org CA"}`,
      `valid   ${this.fault === "expired" ? "09:50 yesterday to 09:50" : "11:50 to 11:50 next day"}`,
      `server clock  ${this.fault === "skew" ? "11:00 (1 h slow)" : "12:00"}`,
    ];
    card.innerHTML = lines.map(text => `<span>${text}</span>`).join("");
    const word = { pass: "pass", fail: "FAIL", skip: "skip", ask: "off" };
    for (const list of lists) {
      list.innerHTML = CHECKS.map(([side, text], i) =>
        side === list.dataset.side
          ? `<li class="${results[i]}"><span class="mark"></span><span>${word[results[i]]}</span><span>${text}</span></li>`
          : "",
      ).join("");
    }
    if (!mutual) {
      outcome.textContent =
        "Server learns: nothing. Every caller looks the same.";
      readout.textContent =
        this.fault === "none"
          ? "Server-only TLS: the caller verified payments, but payments never asked who is calling. The channel is encrypted and anonymous."
          : `Server-only TLS: no certificate is requested, so ${FAULTS[this.fault][1]} goes unnoticed, and so does every other caller.`;
      return;
    }
    outcome.textContent = alert
      ? `Aborted with alert ${alert}. Server learns: nothing; no request is read.`
      : `Server learns: ${ID}orders, admitted by the allow-list.`;
    readout.textContent = SAYS[this.fault];
  }
}

customElements.define("gr-mtls-handshake", MtlsHandshake);
