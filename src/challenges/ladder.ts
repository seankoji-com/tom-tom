import { RIVALS, type FleetBoat } from "../sim/fleet";
import { controlNames } from "../input";
import { ChallengeRun, challenges, lessons } from "./runner";
import { firstSail } from "./first";
import type { Challenge, LessonOptions } from "./course";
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
  /** How the next coached lesson is sailed: from which tack, and guided or on your own. Retries keep it. */
  let lessonOptions: LessonOptions = { side: 1, guided: true };
  const predict = document.querySelector<HTMLElement>("#predict")!;
  function syncQuestion() {
    const question = run?.question;
    predict.hidden = !question || menu;
    if (!question || menu) return;
    const [a, b] = question.options;
    document.querySelector("#predict-question")!.textContent = "Predict first: " + question.question;
    document.querySelector("#predict-a")!.textContent = "1 · " + a;
    document.querySelector("#predict-b")!.textContent = "2 · " + b;
  }
  function answer(choice: 0 | 1 | null) {
    run?.predict(choice);
    syncQuestion();
    (document.activeElement as HTMLElement | null)?.blur();
  }
  document.querySelector<HTMLButtonElement>("#predict-a")!.onclick = () => answer(0);
  document.querySelector<HTMLButtonElement>("#predict-b")!.onclick = () => answer(1);
  document.querySelector<HTMLButtonElement>("#predict-skip")!.onclick = () => answer(null);
  window.addEventListener("keydown", e => {
    if (!run?.question || menu || e.repeat) return;
    if (e.key === "1" || e.key === "2") { e.preventDefault(); answer(e.key === "1" ? 0 : 1); }
  });
  function launch(challenge: Challenge, events: readonly InputEvent[] = [], options?: Partial<LessonOptions>) {
    if (challenge !== firstSail && !challenge.coached && !progress.unlocked(challenges.indexOf(challenge))) return;
    close();
    if (options) lessonOptions = { ...lessonOptions, ...options };
    run = new ChallengeRun(challenge, events, hooks.player(), lessonOptions);
    document.body.classList.remove("river-pop");
    document.body.classList.add("river-run");
    if (window.AudioContext) {
      sound ??= new AudioContext();
      if (sound.state !== "running") void sound.resume().catch(() => {});
    }
    document.body.classList.toggle("lesson", run.lesson);
    document.body.classList.toggle("coached", run.coached);
    document.body.classList.toggle("wind-lab", challenge.id === "wind-lab");
    document.body.classList.toggle("balance", challenge.coached?.weight === "notches");
    hooks.launched();
    syncQuestion();
    const step = run.stepInfo;
    hooks.voice(controlNames(run.coached && step && run.options.guided ? step.line : run.challenge.brief));
  }
  function retry(events: readonly InputEvent[] = []) {
    if (run) launch(run.challenge, events);
  }
  function exit() {
    close(); run = null; syncQuestion();
    document.body.classList.remove("river-run", "lesson", "river-pop", "coached", "wind-lab", "balance");
    hooks.leave();
  }
  /** The coach lessons: tacking, the wind lab, gybing and three balance lessons. No stars, no clock. */
  function showLessons() {
    menu = true;
    hooks.changed();
    syncQuestion();
    const panel = modal(), header = el("header", "", "river-header");
    header.append(el("h1", "Coach lessons"));
    panel.append(header, el("p", "Step-by-step lessons with no clock. Try each one guided, then on your own and from the other tack."));
    const cards = el("div"); cards.id = "lesson-cards"; panel.append(cards);
    for (const lesson of lessons) {
      const b = el("button", "", "river-card");
      b.dataset.lesson = lesson.id;
      const icon = el("span", lesson.coached?.group ? "⚖️" : lesson.id === "wind-lab" ? "🌬️" : "⛵", "river-icon");
      icon.setAttribute("aria-hidden", "true");
      b.append(icon, el("strong", lesson.title), el("small", lesson.skill + (lesson.coached?.mirror ? " · both tacks" : "")));
      b.onclick = () => brief(lesson);
      cards.append(b);
    }
    const bottom = el("div", "", "river-bottom"); panel.append(bottom);
    button(bottom, run ? "Back to race" : hooks.docked() ? "Main menu" : "Back to sailing", run ? exit : close, true);
    button(bottom, "River ladder", showMenu, true);
  }
  function brief(c: Challenge) {
    menu = true;
    const panel = modal(true);
    panel.append(el("h2", c.title), el("p", controlNames(c.brief)), el("p", c.medals));
    const row = el("div", "", "river-bottom");
    panel.append(row);
    if (c.coached) {
      let side = lessonOptions.side;
      const tack = c.coached.mirror ? el("p", "", "lesson-tack") : null;
      const showTack = () => { if (tack) tack.textContent = "Starting on " + (side > 0 ? "port" : "starboard") + " tack."; };
      showTack();
      if (tack) panel.insertBefore(tack, row);
      button(row, "Guided", () => launch(c, [], { side, guided: true })).focus();
      button(row, "On your own", () => launch(c, [], { side, guided: false }));
      if (c.coached.mirror) button(row, "Other tack", () => { side = side > 0 ? -1 : 1; showTack(); }, true);
      button(row, "Back", showLessons, true);
      return;
    }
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
    const coach = el("button", "", "fleet-link");
    coach.append(el("strong", "Coach lessons"), el("span", "Tack, gybe, wind and balance ›"));
    coach.onclick = showLessons;
    panel.append(coach, photos);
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
      button(actions, "Coach lessons", showLessons, true);
      button(actions, "River ladder", showMenu, true);
      button(actions, "Try again", () => retry(), true);
      return;
    }
    if (run.coached && c.coached) {
      const { side, guided } = run.options;
      const header = el("header", "", "river-header");
      header.append(el("h1", n ? c.coached.done : "Another go?"));
      panel.append(header, el("p", controlNames(run.line)));
      if (n) panel.append(el("p", c.coached.mirror
        ? "Now try it from " + (side > 0 ? "starboard" : "port") + " tack" + (guided ? ", or on your own." : ".")
        : guided ? "Now try it on your own, without the coach's hints." : "Pick another lesson, or run it again."));
      const row = el("div", "", "river-bottom"); panel.append(row);
      if (n && c.coached.mirror) button(row, "Other tack", () => launch(c, [], { side: side > 0 ? -1 : 1 })).focus();
      button(row, guided ? "On your own" : "Guided", () => launch(c, [], { guided: !guided }), !!n && c.coached.mirror);
      button(row, controlNames("Retry (R)"), () => retry(), true);
      button(row, "Lessons", showLessons, true);
      if (!row.querySelector(":focus")) row.querySelector("button")?.focus();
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
  document.querySelector<HTMLButtonElement>("#skills")!.onclick = () => {
    document.querySelector<HTMLDialogElement>("#options")!.close();
    showMenu();
  };
  document.querySelector<HTMLButtonElement>("#first")!.onclick = () => launch(firstSail);
  dialog.addEventListener("cancel", e => {
    e.preventDefault();
    if (run && run.stars !== null) { if (menu) result(); else showMenu(); }
    else close();
  });
  dialog.addEventListener("keydown", e => { if (e.key !== "r" && e.key !== "R") e.stopPropagation(); });
  return {
    get run() { return run; }, get menu() { return menu; }, get club() { return clubOverride || progress.club; },
    showMenu, showLessons, retry, exit,
    step() {
      if (!run || menu || run.stars !== null) return;
      const before = run.index;
      run.step();
      syncQuestion();
      if (before !== run.index) {
        const next = run.stars === null && run.options.guided ? run.stepInfo?.line : undefined;
        pop(); hooks.voice(controlNames(run.line + (run.coached && next ? " " + next : "")));
        document.body.classList.remove("river-pop");
        void document.body.offsetWidth;
        document.body.classList.add("river-pop");
      }
      if (run.stars !== null) {
        if (run.stars && before === run.index) { pop(); hooks.voice("Time! You kept her flat."); }
        if (!run.lesson && !run.coached) { progress.award(run.challenge.id, run.stars); starsChanged(); }
        result();
      }
    },
  };
}
