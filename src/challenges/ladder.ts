import { RIVALS, type FleetBoat } from "../sim/fleet";
import { controlNames } from "../input";
import { ChallengeRun, challenges } from "./runner";
import { firstSail } from "./first";
import type { Challenge } from "./course";
import { LadderProgress } from "./progress";
import type { InputEvent } from "../sim/race";
import "./ladder.css";

const icons = ["🎾", "🛟", "⛵", "🚩", "🌊", "⚓"];
const el = <K extends keyof HTMLElementTagNameMap>(tag: K, value = "", css = "") => {
  const node = document.createElement(tag); node.textContent = value; node.className = css; return node;
};
const medals = (n: number) => "★".repeat(n) + "☆".repeat(3 - n);
export function bindLadder(hooks: {
  player(): FleetBoat;
  docked(): boolean; race(club: boolean): void; launched(): void; leave(): void; changed(): void; voice(s: string): void; instruments(stars: number): void;
}, clubOverride: boolean) {
  const progress = new LadderProgress();
  const dialog = document.querySelector<HTMLDialogElement>("#river-dialog")!;
  const openButton = document.querySelector<HTMLButtonElement>("#ladder-open")!;
  const clubButton = document.querySelector<HTMLButtonElement>("#club")!;
  let run: ChallengeRun | null = null, menu = false, sound: AudioContext | undefined;
  const starsChanged = () => {
    hooks.instruments(progress.total);
    const stars = `${progress.total} ${progress.total === 1 ? "star" : "stars"}`;
    document.querySelector("#stars")!.textContent = stars;
    openButton.setAttribute("aria-label", "River ladder, " + stars);
    clubButton.querySelector("svg")!.toggleAttribute("hidden", progress.club || clubOverride);
    clubButton.title = !progress.club && !clubOverride ? "Earn a star in all six river challenges to unlock the club series" : "";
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
  function launch(challenge: Challenge, events: readonly InputEvent[] = []) {
    if (challenge !== firstSail && !progress.unlocked(challenges.indexOf(challenge))) return;
    close();
    run = new ChallengeRun(challenge, events, hooks.player());
    document.body.classList.remove("river-pop");
    document.body.classList.add("river-run");
    if (window.AudioContext) {
      sound ??= new AudioContext();
      if (sound.state !== "running") void sound.resume().catch(() => {});
    }
    document.body.classList.toggle("lesson", run.lesson);
    hooks.launched();
    hooks.voice(controlNames(run.challenge.brief));
  }
  function retry(events: readonly InputEvent[] = []) {
    if (run) launch(run.challenge, events);
  }
  function exit() { close(); run = null; document.body.classList.remove("river-run", "lesson", "river-pop"); hooks.leave(); }
  function brief(c: Challenge) {
    menu = true;
    const panel = modal(true);
    panel.append(el("h2", c.title), el("p", controlNames(c.brief)), el("p", c.medals));
    const row = el("div", "", "river-bottom");
    panel.append(row);
    button(row, "Set sail", () => launch(c)).focus();
    button(row, "Back", showMenu, true);
  }
  // A photo game on shore. Its shuffle never touches the race seed or the star ladder.
  function spotSails() {
    const boats = RIVALS.filter(b => b.livery.rig);
    const pick = (size: number) => Math.floor(Math.random() * size);
    const remaining = [...boats];
    function round() {
      const target = remaining.splice(pick(remaining.length), 1)[0];
      const choices = boats.filter(b => b !== target);
      const take = () => choices.splice(pick(choices.length), 1)[0];
      const cards = [take(), take()];
      cards.splice(pick(3), 0, target);
      const panel = modal();
      const header = el("header", "", "river-header");
      const title = el("h1", "Find sail " + target.sail);
      title.tabIndex = -1;
      header.append(title, el("output", (boats.length - remaining.length) + " / " + boats.length));
      const feedback = el("p", "Read the number that faces you. The other side can show through backwards.");
      feedback.setAttribute("role", "status");
      const gallery = el("div", "", "fleet-choices");
      const row = el("div", "", "river-bottom");
      panel.append(header, feedback, gallery, row);
      button(row, "River ladder", showMenu, true);
      for (const boat of cards) {
        const tile = el("button");
        const image = el("img");
        image.alt = "Sail " + boat.sail;
        image.src = "/fleet/" + boat.sail + ".jpg";
        tile.append(image);
        tile.onclick = () => {
          if (boat !== target) {
            feedback.textContent = "That’s " + boat.sail + ". Look for " + target.sail + ".";
            tile.disabled = true;
            return;
          }
          for (const b of gallery.querySelectorAll("button")) b.disabled = true;
          tile.classList.add("found");
          tile.append(el("strong", "✓ " + target.sail));
          feedback.textContent = (remaining.length ? "Spotted! " : `You found all ${boats.length}! `) +
            "In the game, " + target.sail + " sails as " + target.name + ".";
          const next = button(row, remaining.length ? "Next sail" : "Play again", remaining.length ? round : spotSails);
          row.prepend(next);
          next.focus({ preventScroll: true });
        };
        gallery.append(tile);
      }
      dialog.scrollTop = 0;
      title.focus({ preventScroll: true });
    }
    round();
  }
  function showMenu() {
    menu = true;
    hooks.changed();
    const panel = modal(), header = el("header", "", "river-header");
    header.append(el("h1", "River skills ladder"), el("output", "★ " + progress.total + " / 18"));
    panel.append(header, el("p", progress.club ? "You’ve unlocked the club series!" : "Earn a star in each game to join the club series."));
    const cards = el("div"); cards.id = "river-cards"; panel.append(cards);
    challenges.forEach((c, i) => {
      const b = el("button", "", "river-card");
      const n = progress.stars(c.id);
      b.disabled = !progress.unlocked(i);
      b.title = b.disabled ? "Earn a star in " + challenges[i - 1].title : controlNames(c.brief) + " " + c.medals;
      b.dataset.course = c.id;
      const icon = el("span", icons[i], "river-icon");
      icon.setAttribute("aria-hidden", "true");
      b.append(icon, el("strong", c.title), el("small", c.skill + " · " + (b.disabled ? "Locked" : medals(n))));
      b.onclick = () => brief(c);
      cards.append(b);
    });
    const photos = el("button", "", "fleet-link");
    photos.append(el("strong", "Spot the sail"), el("span", "Club photos ›"));
    photos.onclick = spotSails;
    panel.append(photos);
    const bottom = el("div", "", "river-bottom"); panel.append(bottom);
    button(bottom, run ? "Back to race" : hooks.docked() ? "Main menu" : "Back to sailing", run ? exit : close, true);
    if (progress.club) button(bottom, "Club series", () => hooks.race(true));
    if (run && run.stars === null) button(bottom, "Continue challenge", close);
  }
  function result() {
    if (!run) return;
    menu = false;
    const panel = modal(true), c = run.challenge, n = run.stars!;
    if (run.lesson) {
      panel.append(el("div", "★", "trophy"), el("h2", "You’re sailing!"),
        el("p", "You turned to starboard and eased the sheet. See how a full sail makes your boat speed up?"));
      const actions = el("div", "", "river-bottom");
      panel.append(actions);
      button(actions, "Race now", () => hooks.race(false)).focus();
      button(actions, "River ladder", showMenu, true);
      button(actions, "Try again", () => retry(), true);
      return;
    }
    const title = el("header", "", "river-header");
    title.append(el("h1", n ? c.title : "Another go?"));
    panel.append(title, el("div", medals(n), "river-medals"),
      el("p", n ? (progress.club ? "Club series unlocked!" : "You can sail " + challenges[challenges.indexOf(c) + 1].title + " next.") : controlNames(run.line)),
      el("p", c.medals));
    const row = el("div", "", "river-bottom"); panel.append(row);
    const next = challenges[challenges.indexOf(c) + 1];
    if (n && next) button(row, "Next skill", () => brief(next)).focus();
    if (n && progress.club && !next) button(row, "Club series", () => hooks.race(true)).focus();
    button(row, "River ladder", showMenu);
    button(row, controlNames("Retry (R)"), () => retry(), true);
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
  document.querySelector<HTMLButtonElement>("#skills")!.onclick = showMenu;
  document.querySelector<HTMLButtonElement>("#first")!.onclick = () => launch(firstSail);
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
        pop(); hooks.voice(controlNames(run.line));
        document.body.classList.remove("river-pop");
        void document.body.offsetWidth;
        document.body.classList.add("river-pop");
      }
      if (run.stars !== null) {
        if (run.stars && before === run.index) { pop(); hooks.voice("Time! You kept her flat."); }
        if (!run.lesson) { progress.award(run.challenge.id, run.stars); starsChanged(); }
        result();
      }
    },
  };
}
