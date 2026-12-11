import { ChallengeRun, challenges } from "./runner";
import { LadderProgress } from "./progress";
import type { InputEvent } from "../sim/race";
import "./ladder.css";

const icons = ["🎾", "🛟", "⛵", "🚩", "🌊", "⚓"];
const el = <K extends keyof HTMLElementTagNameMap>(tag: K, value = "", css = "") => {
  const node = document.createElement(tag); node.textContent = value; node.className = css; return node;
};
const medals = (n: number) => "★".repeat(n) + "☆".repeat(3 - n);
export function bindLadder(hooks: {
  launched(): void; leave(): void; changed(): void; voice(s: string): void; instruments(stars: number): void;
}, clubOverride: boolean) {
  const progress = new LadderProgress();
  const dialog = document.querySelector<HTMLDialogElement>("#river-dialog")!;
  const openButton = document.querySelector<HTMLButtonElement>("#ladder-open")!;
  const modeButton = document.querySelector<HTMLButtonElement>("#race-mode")!;
  let run: ChallengeRun | null = null, menu = false, sound: AudioContext | undefined;
  const starsChanged = () => {
    hooks.instruments(progress.total);
    modeButton.title = !progress.club && !clubOverride ? "Earn a star in all six river challenges to unlock the club series" : "";
  };
  starsChanged();
  function close() {
    menu = false;
    if (dialog.open) dialog.close();
    openButton.blur();
  }
  function modal(result = false) {
    dialog.toggleAttribute("data-result", result);
    const panel = el("section", "", "river-panel");
    dialog.replaceChildren(panel);
    if (!dialog.open) dialog.showModal();
    return panel;
  }
  function button(parent: HTMLElement, name: string, click: () => void, secondary = false) {
    const b = el("button", name, "river-button" + (secondary ? " secondary" : ""));
    b.onclick = click; parent.append(b); return b;
  }
  function launch(i: number, events: readonly InputEvent[] = []) {
    if (!progress.unlocked(i)) return;
    close();
    run = new ChallengeRun(challenges[i], events);
    document.body.classList.remove("river-pop");
    document.body.classList.add("river-run");
    if (window.AudioContext) {
      sound ??= new AudioContext();
      if (sound.state !== "running") void sound.resume().catch(() => {});
    }
    hooks.launched();
    hooks.voice(run.challenge.brief);
  }
  function retry(events: readonly InputEvent[] = []) {
    if (run) launch(challenges.indexOf(run.challenge), events);
  }
  function exit() { close(); run = null; document.body.classList.remove("river-run"); hooks.leave(); }
  function showMenu() {
    menu = true;
    hooks.changed();
    const panel = modal(), header = el("header", "", "river-header");
    header.append(el("h1", "River skills ladder"), el("output", "★ " + progress.total + " / 18"));
    panel.append(header, el("p", "Earn a star in each game to join the club series."));
    const cards = el("div"); cards.id = "river-cards"; panel.append(cards);
    challenges.forEach((c, i) => {
      const b = el("button", "", "river-card");
      const n = progress.stars(c.id);
      b.disabled = !progress.unlocked(i);
      b.title = b.disabled ? "Earn a star in " + challenges[i - 1].title : c.brief + " " + c.medals;
      b.dataset.course = c.id;
      const icon = el("span", icons[i], "river-icon");
      icon.setAttribute("aria-hidden", "true");
      b.append(icon, el("strong", c.title), el("small", c.skill + " · " + (b.disabled ? "Locked" : medals(n))));
      b.onclick = () => launch(i);
      cards.append(b);
    });
    const bottom = el("div", "", "river-bottom"); panel.append(bottom);
    button(bottom, run ? "Back to race" : "Back to sailing", run ? exit : close, true);
    if (run && run.stars === null) button(bottom, "Continue challenge", close);
  }
  function result() {
    if (!run) return;
    menu = false;
    const panel = modal(true), c = run.challenge, n = run.stars!;
    const title = el("header", "", "river-header");
    title.append(el("h1", n ? c.title : "Another go?"));
    panel.append(title, el("div", medals(n), "river-medals"),
      el("p", n ? (progress.club ? "Club series unlocked!" : "You can sail " + challenges[challenges.indexOf(c) + 1].title + " next.") : run.line),
      el("p", c.medals));
    const row = el("div", "", "river-bottom"); panel.append(row);
    button(row, "River ladder", showMenu);
    button(row, "Retry (R)", () => retry(), true);
  }
  function pop() {
    if (!sound || sound.state !== "running" || document.querySelector("#speaker")?.getAttribute("aria-pressed") === "true") return;
    const gain = sound.createGain(), osc = sound.createOscillator(), now = sound.currentTime;
    const volume = document.querySelector<HTMLInputElement>("#volume")!.valueAsNumber;
    osc.frequency.setValueAtTime(820, now); osc.frequency.exponentialRampToValueAtTime(340, now + 0.1);
    gain.gain.setValueAtTime(Math.max(0.0001, 0.18 * volume), now); gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.14);
    osc.connect(gain).connect(sound.destination);
    osc.onended = () => { osc.disconnect(); gain.disconnect(); };
    osc.start(now); osc.stop(now + 0.15);
  }
  openButton.onclick = showMenu;
  dialog.addEventListener("cancel", e => {
    e.preventDefault();
    if (run && run.stars !== null) { if (menu) result(); else showMenu(); }
    else close();
  });
  dialog.addEventListener("keydown", e => { if (e.key !== "r" && e.key !== "R") e.stopPropagation(); });
  return {
    get run() { return run; }, get menu() { return menu; }, get club() { return clubOverride || progress.club; },
    showMenu, retry, exit,
    step() {
      if (!run || menu || run.stars !== null) return;
      const before = run.index;
      run.step();
      if (before !== run.index) {
        pop(); hooks.voice(run.line);
        document.body.classList.remove("river-pop");
        void document.body.offsetWidth;
        document.body.classList.add("river-pop");
      }
      if (run.stars !== null) {
        if (run.stars && before === run.index) { pop(); hooks.voice("Time! You kept her flat."); }
        progress.award(run.challenge.id, run.stars); starsChanged(); result();
      }
    },
  };
}
