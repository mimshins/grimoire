/**
 * <gr-oauth-attack> — the authorization code flow with an attacker at a chosen
 * point. Turn the `state` check, PKCE, and exact redirect matching on or off,
 * then step through and see which check, if any, stops the attack. A model of
 * the rules in RFC 9700 for a public client, not of any product.
 *
 * Attributes: `attack` (link | steal | inject | csrf), `state`, `pkce`, `exact`
 * (each "on" to start with that check enabled).
 */
type Check = "exact" | "pkce" | "state";
type Checks = Record<Check, boolean>;
type Attack = {
  name: string;
  /** What happens at each of the five steps when nothing stops it. */
  steps: [string, string, string, string, string];
  /** Indexes of the steps the attacker takes. */
  acts: number[];
  /** Indexes of steps this attack never uses. */
  skips: number[];
  /** Which check stops it, and at which step. */
  stops: Partial<Record<Check, { at: number; why: string }>>;
  harm: string;
};

const NAMES = [
  "Request",
  "Sign-in",
  "Code returns",
  "App receives",
  "Exchange",
];

const ATTACKS: Record<string, Attack> = {
  link: {
    name: "a link with a changed address",
    steps: [
      "A link from the attacker asks the server to send the code to their address.",
      "The victim signs in at the real server and approves.",
      "The server sends the code to the attacker's address.",
      "The real app never sees this response.",
      "The attacker trades the code for tokens. Any verifier it needs is their own.",
    ],
    acts: [0, 4],
    skips: [3],
    stops: {
      exact: {
        at: 0,
        why: "the address is not exactly the registered one, so the server refuses the request",
      },
    },
    harm: "The attacker holds tokens for the victim's account.",
  },
  steal: {
    name: "reading the code on its way back",
    steps: [
      "The app sends the browser to the authorization server.",
      "The victim signs in and approves.",
      "The attacker reads the code on its way back to the app.",
      "The attacker does not wait for the app.",
      "The attacker sends the stolen code to the token endpoint.",
    ],
    acts: [2, 4],
    skips: [3],
    stops: {
      pkce: {
        at: 4,
        why: "the attacker has no code verifier, so the server refuses the code",
      },
    },
    harm: "The attacker holds tokens for the victim's account.",
  },
  inject: {
    name: "a stolen code in the attacker's own session",
    steps: [
      "The attacker, who holds the victim's code, starts a sign-in of their own.",
      "The attacker signs in with their own account.",
      "The attacker replaces the new code with the victim's code.",
      "The app receives the response from the attacker's own browser.",
      "The app trades the victim's code for tokens.",
    ],
    acts: [0, 1, 2],
    skips: [],
    stops: {
      pkce: {
        at: 4,
        why: "the app sends the verifier of the attacker's sign-in, which does not fit the victim's code",
      },
    },
    harm: "The attacker's session in the app now holds the victim's account.",
  },
  csrf: {
    name: "the attacker's code in the victim's browser",
    steps: [
      "The attacker starts a sign-in and keeps the response for later.",
      "The attacker signs in with their own account.",
      "The victim's browser is sent to the app with the attacker's code.",
      "The app receives it while the victim's own sign-in is in progress.",
      "The app trades the attacker's code for tokens.",
    ],
    acts: [0, 1, 2],
    skips: [],
    stops: {
      state: {
        at: 3,
        why: "the state value belongs to the attacker's sign-in, so the app drops the response",
      },
      pkce: {
        at: 4,
        why: "the victim's verifier does not fit the attacker's code, so the server refuses it",
      },
    },
    harm: "The victim is now using the attacker's account, and saves data into it.",
  },
};

const LABELS: Record<Check, string> = {
  exact: "exact redirect match",
  pkce: "PKCE",
  state: "state check",
};
const INTRO = "Choose an attack and the checks, then press Next step.";

const firstStop = (attack: Attack, checks: Checks) =>
  (Object.keys(LABELS) as Check[])
    .flatMap(check => {
      const stop = checks[check] ? attack.stops[check] : undefined;
      return stop ? [{ check, ...stop }] : [];
    })
    .toSorted((a, b) => a.at - b.at)[0];

function message(attack: Attack, checks: Checks, done: number) {
  if (done === 0) return INTRO;
  const at = done - 1;
  const stop = firstStop(attack, checks);
  if (stop?.at === at) {
    return `Stopped at step ${done} (${LABELS[stop.check]}): ${stop.why}.`;
  }
  if (done === NAMES.length) {
    return `Step ${done}: ${attack.steps[at]} The attack worked. ${attack.harm}`;
  }
  return `Step ${done}: ${attack.steps[at]}`;
}

/** Every message the readout can show, so that it can reserve the tallest. */
const MESSAGES = new Set(
  Object.values(ATTACKS).flatMap(attack =>
    Array.from({ length: 8 }, (_, bits) => ({
      exact: !!(bits & 1),
      pkce: !!(bits & 2),
      state: !!(bits & 4),
    })).flatMap(checks =>
      Array.from({ length: NAMES.length + 1 }, (_, done) =>
        message(attack, checks, done),
      ),
    ),
  ),
);

const styles = new CSSStyleSheet();
styles.replaceSync(`
  :host { display: block; font: 0.75rem/1.5 var(--font-mono); color: var(--text-2); }
  .controls { display: flex; flex-wrap: wrap; gap: 0.5rem 0.75rem; align-items: center; margin-bottom: 1.1rem; padding-bottom: 1rem; border-bottom: 1px solid var(--border); }
  button { font: 500 0.75rem var(--font-mono); padding: 0.35rem 0.7rem; color: var(--text); background: var(--surface-2); border: 1px solid var(--border-strong); border-radius: 4px; cursor: pointer; }
  button:hover:not([aria-disabled="true"]) { border-color: var(--accent); }
  button[aria-disabled="true"] { opacity: 0.45; cursor: not-allowed; }
  button:focus-visible, input:focus-visible, select:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
  label { display: inline-flex; gap: 0.4rem; align-items: center; cursor: pointer; }
  .pick { display: grid; gap: 0.25rem; flex: 1 1 100%; }
  select { width: 100%; max-width: 28rem; }
  input { accent-color: var(--accent); }
  ol { list-style: none; margin: 0 0 1rem; padding: 0; display: grid; gap: 0.35rem; }
  li { display: grid; grid-template-columns: 6.5rem minmax(0, 1fr); gap: 0.25rem 0.75rem; padding: 0.4rem 0.6rem; border: 1px solid var(--border); }
  li[data-status="done"] { border-color: var(--border-strong); color: var(--text); }
  li[data-status="attacker"] { border-color: var(--series-2); color: var(--text); }
  li[data-status="stopped"] { border: 3px double var(--text); padding: calc(0.4rem - 2px) calc(0.6rem - 2px); color: var(--text); }
  li[data-status="never"], li[data-status="unused"] { border-style: dashed; color: var(--muted); }
  .status { text-transform: uppercase; letter-spacing: 0.04em; }
  .title { color: var(--text); font-weight: 600; }
  .stack { display: grid; }
  .stack > span { grid-area: 1 / 1; visibility: hidden; }
  .readout { display: grid; margin: 0; color: var(--text); }
  .readout > span { grid-area: 1 / 1; }
  .readout > [aria-hidden] { visibility: hidden; }
  @media (max-width: 30rem) { li { grid-template-columns: minmax(0, 1fr); } }
  @media print { .controls { display: none; } }
`);

const TEMPLATE = `
  <div class="controls" role="group" aria-label="Figure controls">
    <label class="pick">Attack
      <select>${Object.entries(ATTACKS)
        .map(([key, a]) => `<option value="${key}">${a.name}</option>`)
        .join("")}</select></label>
    ${Object.entries(LABELS)
      .map(
        ([key, text]) =>
          `<label><input type="checkbox" value="${key}"> ${text}</label>`,
      )
      .join("")}
    <button type="button" data-action="next">next step</button>
    <button type="button" data-action="reset">restart</button>
  </div>
  <ol>${NAMES.map(
    (name, i) =>
      `<li><span class="status"></span><div><div class="title">${i + 1}. ${name}</div><div class="stack">${Object.entries(
        ATTACKS,
      )
        .map(([key, a]) => `<span data-attack="${key}">${a.steps[i]}</span>`)
        .join("")}</div></div></li>`,
  ).join("")}</ol>
  <p class="readout"><span role="status"></span>${[...MESSAGES]
    .map(text => `<span aria-hidden="true">${text}</span>`)
    .join("")}</p>`;

class OauthAttack extends HTMLElement {
  declare attack: string;
  declare checks: Checks;
  /** Number of steps taken. */
  declare done: number;

  connectedCallback() {
    if (this.shadowRoot) return;
    const root = this.attachShadow({ mode: "open" });
    root.adoptedStyleSheets = [styles];
    root.innerHTML = TEMPLATE;
    const asked = this.getAttribute("attack") ?? "";
    this.attack = Object.hasOwn(ATTACKS, asked) ? asked : "steal";
    this.checks = {
      exact: this.getAttribute("exact") === "on",
      pkce: this.getAttribute("pkce") === "on",
      state: this.getAttribute("state") === "on",
    };
    this.done = 0;
    root.querySelector("select")!.value = this.attack;
    for (const box of root.querySelectorAll("input")) {
      box.checked = this.checks[box.value as Check];
    }
    this.render();

    root.addEventListener("change", event => {
      const control = event.target as HTMLInputElement | HTMLSelectElement;
      if (control instanceof HTMLSelectElement) this.attack = control.value;
      else this.checks[control.value as Check] = control.checked;
      this.done = 0;
      this.render();
    });
    root.addEventListener("click", event => {
      const button = (event.target as Element).closest("button");
      if (!button || button.getAttribute("aria-disabled") === "true") return;
      this.done = button.dataset.action === "next" ? this.done + 1 : 0;
      this.render();
    });
  }

  render() {
    const root = this.shadowRoot!;
    const attack = ATTACKS[this.attack];
    const stop = firstStop(attack, this.checks);
    const over = this.done === NAMES.length || (!!stop && this.done > stop.at);
    root.querySelectorAll("li").forEach((row, i) => {
      let status = "waiting";
      if (stop && i > stop.at && this.done > stop.at) status = "never";
      else if (i < this.done) {
        if (stop?.at === i) status = "stopped";
        else if (attack.skips.includes(i)) status = "unused";
        else status = attack.acts.includes(i) ? "attacker" : "done";
      }
      row.dataset.status = status;
      row.querySelector(".status")!.textContent = {
        waiting: "waiting",
        done: "■ done",
        attacker: "▲ attacker",
        stopped: "✕ stopped",
        never: "never runs",
        unused: "not used",
      }[status]!;
    });
    for (const text of root.querySelectorAll<HTMLElement>("[data-attack]")) {
      text.style.visibility =
        text.dataset.attack === this.attack ? "visible" : "hidden";
    }
    root.querySelector('[role="status"]')!.textContent = message(
      attack,
      this.checks,
      this.done,
    );
    root
      .querySelector('[data-action="next"]')!
      .setAttribute("aria-disabled", String(over));
    root
      .querySelector('[data-action="reset"]')!
      .setAttribute("aria-disabled", String(this.done === 0));
  }
}

customElements.define("gr-oauth-attack", OauthAttack);
