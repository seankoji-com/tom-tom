// The two-player modal: setup, race loop, pause, results and the pass-the-controller time trial.
// Owns its own keyboard and gamepad reading while open (body.couch-playing tells the main game to yield).
import { FLEET, TOM_TOM, liveryKey, type FleetBoat } from "../sim/fleet";
import {
  ASSIST_LABELS, boatInput, COUCH_CODES, controlLabel, DEFAULT_ASSISTS, IDLE, KEY_LAYOUTS, keyIntent, padIndex, padIntent,
  PadNav, snapshotPad, type Assists, type ControlId, type Intent, type NavDirection, type PadSnapshot,
} from "./controls";
import {
  COURSE_IDS, COURSES, createCouchRace, createSeries, formatTime, loadBest, ordinal, raceResult, recordGhost, recordSeries,
  saveIfBest, seriesOver, seriesWinner, stepCouchRace, TICK, type CouchRace, type CourseId, type Ghost, type GhostStore,
  type RaceResult, type Series,
} from "./match";
import { Glide } from "../render/glide";
import { LAND_BOUNDS, loadLand } from "./terrain";
import { CouchView } from "./view";

export type Mode = "quick" | "best3" | "trial";
export const MODES: Record<Mode, { label: string; detail: string }> = {
  quick: { label: "Quick race", detail: "One race, head to head" },
  best3: { label: "Best of three", detail: "First to two wins" },
  trial: { label: "Time trial", detail: "Take turns against a ghost" },
};
export const PLAYER_COLOURS = ["#ff5a4e", "#19b3a6"] as const;
export const PLAYING_CLASS = "couch-playing";

export interface PlayerSetup { fleet: FleetBoat; control: ControlId; assists: Assists }
export interface Setup { mode: Mode; courseId: CourseId; gusts: boolean; players: [PlayerSetup, PlayerSetup] }

const SETUP_KEY = "tomtom.couch.setup";
const SECOND_BOAT = FLEET.find((boat) => boat.name === "Firebolter") ?? FLEET[1];

export function defaultSetup(): Setup {
  return {
    mode: "quick", courseId: "sprint", gusts: true,
    players: [
      { fleet: TOM_TOM, control: "keys-left", assists: { ...DEFAULT_ASSISTS } },
      { fleet: SECOND_BOAT, control: "keys-right", assists: { ...DEFAULT_ASSISTS } },
    ],
  };
}

/** A saved setup, with anything unknown replaced by the defaults. */
export function parseSetup(text: string | null): Setup {
  const setup = defaultSetup();
  if (!text) return setup;
  try {
    const saved = JSON.parse(text) as Record<string, unknown>;
    if (typeof saved.mode === "string" && saved.mode in MODES) setup.mode = saved.mode as Mode;
    if (typeof saved.courseId === "string" && saved.courseId in COURSES) setup.courseId = saved.courseId as CourseId;
    if (typeof saved.gusts === "boolean") setup.gusts = saved.gusts;
    if (Array.isArray(saved.players)) {
      saved.players.slice(0, 2).forEach((value, i) => {
        if (!value || typeof value !== "object") return;
        const player = value as Record<string, unknown>;
        const fleet = FLEET.find((boat) => liveryKey(boat) === player.fleet);
        if (fleet) setup.players[i].fleet = fleet;
        if (player.control === "keys-left" || player.control === "keys-right") setup.players[i].control = player.control;
        const assists = player.assists as Record<string, unknown> | undefined;
        for (const key of Object.keys(DEFAULT_ASSISTS) as (keyof Assists)[]) {
          if (typeof assists?.[key] === "boolean") setup.players[i].assists[key] = assists[key] as boolean;
        }
      });
    }
  } catch {
    // Keep the defaults.
  }
  return setup;
}

export const serialiseSetup = (setup: Setup) => JSON.stringify({
  ...setup,
  // Pads come and go between visits, so only the keyboard halves are remembered.
  players: setup.players.map((p) => ({ fleet: liveryKey(p.fleet), control: p.control.startsWith("pad-") ? undefined : p.control, assists: p.assists })),
});

/**
 * Gives `player` the control `id`; in a head-to-head race the other player cannot share it, so they swap.
 * In a time trial one controller is passed between players, so sharing is fine.
 */
export function assignControl(setup: Setup, player: 0 | 1, id: ControlId) {
  const other = setup.players[1 - player];
  if (setup.mode !== "trial" && other.control === id) other.control = setup.players[player].control;
  setup.players[player].control = id;
}

/** The controls a player can cycle through: both keyboard halves, then every connected pad. */
export function controlChoices(pads: readonly number[]): ControlId[] {
  return ["keys-left", "keys-right", ...pads.map((i) => `pad-${i}` as ControlId)];
}

function storage(): GhostStore | null {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

type Screen = "setup" | "race" | "pause" | "result" | "pass";

interface Trial { runner: 0 | 1; times: (number | null)[]; ghosts: (Ghost | null)[]; best: Ghost | null; newBest: boolean }

let landPromise: Promise<HTMLCanvasElement | null> | null = null;

export class CouchApp {
  private dialog: HTMLDialogElement;
  private canvas: HTMLCanvasElement;
  private view: CouchView;
  private setup: Setup;
  private screen: Screen = "setup";
  private race: CouchRace;
  private series: Series = createSeries(1);
  private trial: Trial | null = null;
  private frames: number[] = [];
  private held = new Set<string>();
  private pads = new Map<number, PadSnapshot>();
  private padNames = new Map<number, string>();
  private navs = new Map<number, PadNav>();
  private raf = 0;
  private last = 0;
  private accumulator = 0;
  private readonly glide = new Glide();
  private lost: (0 | 1)[] = [];
  private observer: ResizeObserver | null = null;
  private cleanups: (() => void)[] = [];
  private closed = false;

  constructor(private onClosed: () => void, private returnFocus: HTMLElement | null) {
    this.setup = parseSetup(this.read(SETUP_KEY));
    this.dialog = document.createElement("dialog");
    this.dialog.className = "couch";
    this.dialog.setAttribute("aria-label", "Two-player racing");
    this.dialog.innerHTML = TEMPLATE;
    this.canvas = this.dialog.querySelector("canvas")!;
    this.view = new CouchView(this.canvas);
    this.race = this.makeRace();
  }

  open() {
    document.body.append(this.dialog);
    document.body.classList.add(PLAYING_CLASS);
    this.dialog.showModal();
    this.listen();
    this.pollPads();
    // Pads already plugged in take the seats, in order.
    const connected = [...this.pads.keys()];
    if (connected[0] !== undefined && !this.setup.players.some((p) => p.control.startsWith("pad-"))) {
      assignControl(this.setup, 0, `pad-${connected[0]}`);
      if (connected[1] !== undefined) assignControl(this.setup, 1, `pad-${connected[1]}`);
    }
    for (const nav of this.navs.values()) nav.primed = true;
    this.view.resize();
    this.show("setup");
    landPromise ??= loadLand();
    landPromise.then((land) => {
      if (!this.closed && land) this.view.setLand(land, LAND_BOUNDS);
    });
    this.last = performance.now();
    this.raf = requestAnimationFrame(this.frame);
  }

  close() {
    if (this.closed) return;
    this.closed = true;
    cancelAnimationFrame(this.raf);
    for (const cleanup of this.cleanups.splice(0)) cleanup();
    this.observer?.disconnect();
    this.held.clear();
    if (this.dialog.open) this.dialog.close();
    this.dialog.remove();
    document.body.classList.remove(PLAYING_CLASS);
    this.returnFocus?.focus();
    this.onClosed();
  }

  private read(key: string) {
    try {
      return storage()?.getItem(key) ?? null;
    } catch {
      return null;
    }
  }

  private save() {
    try {
      storage()?.setItem(SETUP_KEY, serialiseSetup(this.setup));
    } catch {
      // Private windows may refuse; the setup just is not remembered.
    }
  }

  private on<K extends keyof WindowEventMap>(target: Window, type: K, handler: (event: WindowEventMap[K]) => void, capture?: boolean): void;
  private on(target: EventTarget, type: string, handler: (event: Event) => void, capture?: boolean): void;
  private on(target: EventTarget, type: string, handler: (event: never) => void, capture = false) {
    const listener = handler as unknown as EventListener;
    target.addEventListener(type, listener, capture);
    this.cleanups.push(() => target.removeEventListener(type, listener, capture));
  }

  private listen() {
    this.on(window, "keydown", (event) => this.keyDown(event), true);
    // Key releases still reach the game underneath, so nothing it was holding sticks.
    this.on(window, "keyup", (event) => this.held.delete(event.code), true);
    this.on(window, "blur", () => this.held.clear());
    this.on(document, "visibilitychange", () => {
      if (!document.hidden) return;
      this.held.clear();
      if (this.screen === "race") this.pause("Paused while the game was in the background.");
    });
    this.on(this.dialog, "cancel", (event) => {
      event.preventDefault();
      this.back();
    });
    this.on(this.dialog, "click", (event) => {
      const button = (event.target as Element).closest<HTMLButtonElement>("button[data-act]");
      if (button && !button.disabled) this.act(button.dataset.act!, button);
    });
    this.on(window, "gamepaddisconnected", () => this.pollPads());
    this.on(window, "gamepadconnected", () => {
      this.pollPads();
      if (this.screen === "setup") this.renderSetup();
    });
    if (typeof ResizeObserver === "function") {
      this.observer = new ResizeObserver(() => this.view.resize());
      this.observer.observe(this.canvas);
    } else {
      this.on(window, "resize", () => this.view.resize());
    }
  }

  private keyDown(event: KeyboardEvent) {
    // Keep every key from the game underneath while the couch is open.
    event.stopPropagation();
    if (event.metaKey || event.ctrlKey || event.altKey) return;
    if (this.screen === "race") {
      if (event.code === "Escape" || event.code === "KeyP") {
        event.preventDefault();
        if (!event.repeat) this.pause("Paused.");
        return;
      }
      if (COUCH_CODES.has(event.code) || ["Space", "Enter", "Tab"].includes(event.code)) {
        event.preventDefault();
        this.held.add(event.code);
      }
      return;
    }
    if (event.code === "Escape") {
      event.preventDefault();
      if (!event.repeat) this.back();
      return;
    }
    const direction = ({ ArrowUp: "up", ArrowDown: "down", ArrowLeft: "left", ArrowRight: "right" } as Record<string, NavDirection>)[event.code];
    if (direction) {
      event.preventDefault();
      this.moveFocus(direction);
    }
  }

  private pollPads() {
    const list = typeof navigator.getGamepads === "function" ? navigator.getGamepads() : [];
    const seen = new Set<number>();
    for (const pad of list) {
      if (!pad || !pad.connected) continue;
      seen.add(pad.index);
      this.pads.set(pad.index, snapshotPad(pad));
      this.padNames.set(pad.index, pad.id);
      if (!this.navs.has(pad.index)) this.navs.set(pad.index, new PadNav());
    }
    for (const index of [...this.pads.keys()]) {
      if (seen.has(index)) continue;
      this.pads.delete(index);
      this.navs.delete(index);
    }
  }

  private frame = (now: number) => {
    if (this.closed) return;
    const dt = Math.min(0.1, Math.max(0, (now - this.last) / 1000));
    this.last = now;
    this.pollPads();
    this.padMenus(now / 1000);
    if (this.screen === "race") this.simulate(dt);
    // Drawn between two sim ticks, so the boats move evenly at any display rate.
    const tick = this.glide.place(this.race, this.race.racers.map((racer) => racer.boat), this.screen === "race" ? this.accumulator / TICK : 1);
    this.view.draw({
      race: this.race,
      tick,
      follow: this.race.racers.map((_, i) => i),
      players: this.racerTags(),
      ghosts: this.ghostList(),
      banner: this.banner(),
      time: now / 1000,
      dt,
    });
    this.glide.restore();
    this.raf = requestAnimationFrame(this.frame);
  };

  private simulate(dt: number) {
    // A seat's pad went away: stop the race until it is back or the seat changes controls.
    const lost = this.activePlayers().filter((p) => {
      const index = padIndex(this.setup.players[p].control);
      return index >= 0 && !this.pads.has(index);
    });
    if (lost.length) {
      this.lost = lost;
      this.pause(lost.map((p) => `Player ${p + 1}'s gamepad disconnected.`).join(" ") + " Reconnect it, or switch to the keyboard.");
      return;
    }
    this.accumulator = Math.min(this.accumulator + dt, TICK * 6);
    const players = this.activePlayers();
    while (this.accumulator >= TICK) {
      this.accumulator -= TICK;
      const inputs = this.race.racers.map((racer, i) => {
        const player = this.setup.players[players[i]];
        return boatInput(racer.boat, this.intent(player.control), player.assists);
      });
      stepCouchRace(this.race, inputs);
      this.glide.note(this.race, this.race.racers.map((racer) => racer.boat));
      if (this.trial) recordGhost(this.frames, this.race);
      if (this.race.status === "finished") {
        this.finishRace();
        return;
      }
    }
  }

  private intent(control: ControlId): Intent {
    if (control === "keys-left" || control === "keys-right") return keyIntent(KEY_LAYOUTS[control], this.held);
    const pad = this.pads.get(padIndex(control));
    return pad ? padIntent(pad) : { ...IDLE };
  }

  /** Players in the race now, by racer index. */
  private activePlayers(): (0 | 1)[] {
    return this.trial ? [this.trial.runner] : [0, 1];
  }

  private racerTags() {
    return this.activePlayers().map((p) => ({ colour: PLAYER_COLOURS[p], tag: `P${p + 1}` }));
  }

  private ghostList() {
    if (!this.trial || this.screen === "setup") return [];
    const list: { ghost: Ghost; label: string }[] = [];
    const { best } = this.trial;
    if (this.trial.runner === 1 && this.trial.ghosts[0]) list.push({ ghost: this.trial.ghosts[0], label: `P1 ghost ${formatTime(this.trial.times[0])}` });
    if (best && !list.some((item) => item.ghost === best)) list.push({ ghost: best, label: `Best ${formatTime(best.time)}` });
    return list;
  }

  private banner() {
    if (this.screen === "setup" || this.trial) return "";
    if (this.setup.mode === "best3") return `Best of three · P1 ${this.series.wins[0]} – ${this.series.wins[1]} P2`;
    return "";
  }

  private padMenus(now: number) {
    for (const [index, pad] of this.pads) {
      const nav = this.navs.get(index)!;
      const events = nav.update(pad, now);
      if (nav.primed) {
        if (!pad.buttons.some((value) => value > 0.35)) nav.primed = false;
        continue;
      }
      if (this.screen === "race") {
        if (events.start) this.pause("Paused.");
        continue;
      }
      if (this.screen === "setup" && events.confirm && !this.setup.players.some((p) => padIndex(p.control) === index)) {
        // A new pad's first A press takes the first seat still on the keyboard.
        const seat = this.setup.players.findIndex((p) => !p.control.startsWith("pad-"));
        if (seat >= 0) {
          assignControl(this.setup, seat as 0 | 1, `pad-${index}`);
          this.renderSetup();
          this.say(`Gamepad ${index + 1} is Player ${seat + 1}.`);
          continue;
        }
      }
      if (events.move) this.moveFocus(events.move);
      if (events.confirm) {
        const focused = document.activeElement;
        if (focused instanceof HTMLButtonElement && this.dialog.contains(focused) && !focused.disabled) focused.click();
      }
      if (events.back) this.back();
      if (events.start && this.screen === "setup") this.startFromSetup();
      else if (events.start && this.screen === "pause") this.resume();
    }
  }

  private moveFocus(direction: NavDirection) {
    const screen = this.dialog.querySelector<HTMLElement>(`[data-screen="${this.screen}"]`);
    if (!screen) return;
    const buttons = [...screen.querySelectorAll<HTMLButtonElement>("button:not([disabled])")].filter((b) => b.offsetParent !== null);
    if (!buttons.length) return;
    const current = document.activeElement instanceof HTMLButtonElement && buttons.includes(document.activeElement) ? document.activeElement : null;
    if (!current) {
      buttons[0].focus();
      return;
    }
    const from = current.getBoundingClientRect();
    const fx = from.left + from.width / 2, fy = from.top + from.height / 2;
    let best: HTMLButtonElement | null = null;
    let bestScore = Infinity;
    for (const button of buttons) {
      if (button === current) continue;
      const r = button.getBoundingClientRect();
      const dx = r.left + r.width / 2 - fx, dy = r.top + r.height / 2 - fy;
      const primary = direction === "up" ? -dy : direction === "down" ? dy : direction === "left" ? -dx : dx;
      const secondary = direction === "up" || direction === "down" ? Math.abs(dx) : Math.abs(dy);
      if (primary <= 4) continue;
      const score = primary + secondary * 2.2;
      if (score < bestScore) {
        bestScore = score;
        best = button;
      }
    }
    best?.focus();
    best?.scrollIntoView({ block: "nearest" });
  }

  private show(screen: Screen) {
    this.screen = screen;
    for (const section of this.dialog.querySelectorAll<HTMLElement>("[data-screen]")) section.hidden = section.dataset.screen !== screen;
    this.dialog.classList.toggle("couch-racing", screen === "race");
    this.dialog.classList.toggle("couch-split", screen === "race" && !this.trial);
    if (screen === "setup") this.renderSetup();
    const panel = this.dialog.querySelector<HTMLElement>(`[data-screen="${screen}"]`);
    if (panel) panel.scrollTop = 0;
    const compactSetup = screen === "setup" && panel && panel.scrollHeight > panel.clientHeight;
    const first = panel?.querySelector<HTMLButtonElement>(compactSetup
      ? '[data-act="mode"][aria-pressed="true"]' : "[data-default]");
    if (first) first.focus({ preventScroll: true });
    else if (screen === "race") this.canvas.focus();
  }

  private say(text: string) {
    const live = this.dialog.querySelector(".couch-live");
    if (live) live.textContent = text;
  }

  private back() {
    if (this.screen === "race") this.pause("Paused.");
    else if (this.screen === "pause") this.resume();
    else if (this.screen === "setup") this.close();
    else this.toSetup();
  }

  private act(action: string, button: HTMLButtonElement) {
    const setup = this.setup;
    const player = Number(button.dataset.player ?? 0) as 0 | 1;
    switch (action) {
      case "mode":
        setup.mode = button.dataset.value as Mode;
        if (setup.mode !== "trial" && setup.players[0].control === setup.players[1].control) {
          setup.players[1].control = setup.players[0].control === "keys-right" ? "keys-left" : "keys-right";
        }
        break;
      case "course":
        setup.courseId = button.dataset.value as CourseId;
        break;
      case "gusts":
        setup.gusts = !setup.gusts;
        break;
      case "boat": {
        const step = Number(button.dataset.step);
        const index = FLEET.indexOf(setup.players[player].fleet);
        setup.players[player].fleet = FLEET[(index + step + FLEET.length) % FLEET.length];
        break;
      }
      case "control": {
        const choices = controlChoices([...this.pads.keys()]);
        const index = choices.indexOf(setup.players[player].control);
        assignControl(setup, player, choices[(index + 1) % choices.length]);
        break;
      }
      case "assist": {
        const key = button.dataset.value as keyof Assists;
        setup.players[player].assists[key] = !setup.players[player].assists[key];
        break;
      }
      case "help": {
        const help = this.dialog.querySelector<HTMLElement>("#couch-help")!;
        help.hidden = !help.hidden;
        button.setAttribute("aria-expanded", String(!help.hidden));
        return;
      }
      case "pause": return this.pause("Paused.");
      case "start": return this.startFromSetup();
      case "close": return this.close();
      case "resume": return this.resume();
      case "restart": return this.restart();
      case "setup": return this.toSetup();
      case "keyboard": return this.switchLostToKeyboard();
      case "next": return this.nextRace();
      case "pass-go": return this.beginTrialRun();
      default: return;
    }
    this.save();
    this.race = this.makeRace();
    this.view.resetCameras();
    this.renderSetup();
    button.focus();
  }

  private makeRace(seed = 7) {
    const fleets = this.trial ? [this.setup.players[this.trial.runner].fleet] : this.setup.players.map((p) => p.fleet);
    return createCouchRace({ courseId: this.setup.courseId, fleets, gusts: this.setup.gusts, seed });
  }

  private startFromSetup() {
    if (this.dialog.querySelector<HTMLButtonElement>('[data-act="start"]')!.disabled) return;
    this.save();
    this.series = createSeries(this.setup.mode === "best3" ? 3 : 1);
    if (this.setup.mode === "trial") {
      this.trial = { runner: 0, times: [null, null], ghosts: [null, null], best: loadBest(storage(), this.setup.courseId), newBest: false };
      this.beginTrialRun();
      return;
    }
    this.trial = null;
    this.beginRace();
  }

  private beginRace() {
    this.race = this.makeRace(7 + this.series.results.length * 13 + Math.floor(Math.random() * 1000));
    this.startRunning();
  }

  private beginTrialRun() {
    this.frames = [];
    // Both runs sail the same breeze, so the ghost is a fair race.
    this.race = this.makeRace(7);
    this.startRunning();
  }

  private startRunning() {
    this.view.resetCameras();
    this.accumulator = 0;
    this.held.clear();
    for (const nav of this.navs.values()) nav.primed = true;
    this.show("race");
    this.say("Race starting. Ten seconds to the gun.");
  }

  private pause(reason: string) {
    if (this.screen !== "race") return;
    this.held.clear();
    const section = this.dialog.querySelector<HTMLElement>('[data-screen="pause"]')!;
    section.querySelector(".couch-reason")!.textContent = reason;
    const keyboard = section.querySelector<HTMLButtonElement>('[data-act="keyboard"]')!;
    keyboard.hidden = !this.lost.length;
    this.show("pause");
    if (this.lost.length) keyboard.focus();
    this.say(reason);
  }

  private resume() {
    if (this.screen !== "pause") return;
    this.lost = [];
    this.accumulator = 0;
    for (const nav of this.navs.values()) nav.primed = true;
    this.show("race");
  }

  private switchLostToKeyboard() {
    for (const p of this.lost) {
      const other = this.setup.players[1 - p].control;
      this.setup.players[p].control = other === "keys-left" ? "keys-right" : "keys-left";
    }
    this.lost = [];
    this.save();
    this.resume();
  }

  private restart() {
    if (this.trial) this.beginTrialRun();
    else this.beginRace();
  }

  private toSetup() {
    this.trial = null;
    this.lost = [];
    this.race = this.makeRace();
    this.view.resetCameras();
    this.show("setup");
  }

  private finishRace() {
    const result = raceResult(this.race);
    if (this.trial) {
      const trial = this.trial;
      const runner = trial.runner;
      const time = result.times[0];
      trial.times[runner] = time;
      if (time !== null) {
        const fleet = this.setup.players[runner].fleet;
        const ghost: Ghost = { courseId: this.setup.courseId, name: `P${runner + 1} ${fleet.name}`, sail: fleet.sail,
          colour: PLAYER_COLOURS[runner], time, frames: this.frames.slice() };
        trial.ghosts[runner] = ghost;
        if (saveIfBest(storage(), ghost)) trial.newBest = true;
      }
      if (runner === 0) {
        trial.runner = 1;
        // Behind the pass screen, Player 2's boat waits on the line beside Player 1's ghost.
        this.race = this.makeRace(7);
        this.view.resetCameras();
        this.renderPass();
        this.show("pass");
        return;
      }
      this.renderTrialResult();
      this.show("result");
      return;
    }
    this.series = recordSeries(this.series, result);
    this.renderRaceResult(result);
    this.show("result");
  }

  private nextRace() {
    if (this.trial) {
      this.trial = { runner: 0, times: [null, null], ghosts: [null, null], best: loadBest(storage(), this.setup.courseId), newBest: false };
      this.beginTrialRun();
      return;
    }
    if (seriesOver(this.series)) this.series = createSeries(this.series.bestOf);
    this.beginRace();
  }

  // Rendering the DOM screens.

  private renderSetup() {
    const root = this.dialog.querySelector<HTMLElement>('[data-screen="setup"]')!;
    const setup = this.setup;
    for (const button of root.querySelectorAll<HTMLButtonElement>('[data-act="mode"]')) button.setAttribute("aria-pressed", String(button.dataset.value === setup.mode));
    for (const button of root.querySelectorAll<HTMLButtonElement>('[data-act="course"]')) button.setAttribute("aria-pressed", String(button.dataset.value === setup.courseId));
    const gusts = root.querySelector<HTMLButtonElement>('[data-act="gusts"]')!;
    gusts.setAttribute("aria-checked", String(setup.gusts));
    gusts.querySelector(".couch-state")!.textContent = setup.gusts ? "On" : "Off";
    setup.players.forEach((player, i) => {
      const card = root.querySelector<HTMLElement>(`[data-card="${i}"]`)!;
      card.querySelector(".couch-boat-name")!.textContent = player.fleet.name;
      card.querySelector(".couch-boat-sail")!.textContent = `Sail ${player.fleet.sail}`;
      card.querySelector<HTMLElement>(".couch-boat-swatch")!.style.background = player.fleet.livery.sail;
      const index = padIndex(player.control);
      const connected = index < 0 || this.pads.has(index);
      card.querySelector('[data-act="control"] .couch-state')!.textContent =
        controlLabel(player.control, this.padNames.get(index)) + (connected ? "" : " (not connected)");
      for (const button of card.querySelectorAll<HTMLButtonElement>('[data-act="assist"]')) {
        button.setAttribute("aria-checked", String(player.assists[button.dataset.value as keyof Assists]));
      }
      card.querySelector(".couch-keys")!.textContent = controlSummary(player.control);
    });
    const note = root.querySelector(".couch-note")!;
    const lost = setup.players.some((p) => padIndex(p.control) >= 0 && !this.pads.has(padIndex(p.control)));
    note.textContent = lost ? "A chosen gamepad is not connected. Press a button on it, or pick another control."
      : setup.mode === "trial" ? "Players take turns on the same course and breeze. Player 2 races Player 1's ghost."
      : this.pads.size ? "Press A on another gamepad to take a keyboard seat." : "Plug in gamepads and press a button, or share the keyboard.";
    root.querySelector<HTMLButtonElement>('[data-act="start"]')!.disabled = lost;
  }

  private renderPass() {
    const root = this.dialog.querySelector<HTMLElement>('[data-screen="pass"]')!;
    const time = this.trial!.times[0];
    root.querySelector(".couch-pass-time")!.textContent = time === null ? "Player 1 did not finish." : `Player 1 sailed ${formatTime(time)}.`;
    root.querySelector(".couch-pass-who")!.textContent =
      `Pass to Player 2 (${controlLabel(this.setup.players[1].control, this.padNames.get(padIndex(this.setup.players[1].control)))}).`;
    this.say(`${root.querySelector(".couch-pass-time")!.textContent} ${root.querySelector(".couch-pass-who")!.textContent}`);
  }

  private renderTrialResult() {
    const trial = this.trial!;
    const root = this.dialog.querySelector<HTMLElement>('[data-screen="result"]')!;
    const [a, b] = trial.times;
    const winner = a === null && b === null ? null : b === null || (a !== null && a < b) ? 0 : a === null || b < a ? 1 : null;
    root.querySelector(".couch-headline")!.textContent = winner === null ? "Dead heat!" : `Player ${winner + 1} is fastest!`;
    const rows = [0, 1].map((p) => ({ p, time: trial.times[p] })).sort((x, y) => (x.time ?? Infinity) - (y.time ?? Infinity));
    this.fillTable(root, rows.map(({ p, time }, i) => [ordinal(i + 1), p, this.setup.players[p].fleet.name, formatTime(time),
      i > 0 && time !== null && rows[0].time !== null ? `+${(time - rows[0].time).toFixed(1)} s` : ""]));
    const best = loadBest(storage(), this.setup.courseId);
    root.querySelector(".couch-series")!.textContent = (trial.newBest ? "New course record! " : "") +
      (best ? `${COURSES[this.setup.courseId].label} record: ${formatTime(best.time)} (${best.name}).` : "");
    root.querySelector<HTMLButtonElement>('[data-act="next"]')!.textContent = "Go again";
    this.sayResult(root);
  }

  private renderRaceResult(result: RaceResult) {
    const root = this.dialog.querySelector<HTMLElement>('[data-screen="result"]')!;
    const winner = result.winner;
    const series = this.series;
    const champion = seriesWinner(series);
    const headline = winner === null ? (result.times.every((t) => t === null) ? "Nobody finished" : "Dead heat!")
      : `Player ${winner + 1} wins!`;
    root.querySelector(".couch-headline")!.textContent = series.bestOf > 1 && champion !== null
      ? `Player ${champion + 1} wins the regatta!` : headline;
    const first = result.times[result.order[0]];
    this.fillTable(root, result.order.map((p, i) => [ordinal(i + 1), p, this.setup.players[p].fleet.name, formatTime(result.times[p]),
      i > 0 && first !== null && result.times[p] !== null ? `+${(result.times[p]! - first).toFixed(1)} s` : ""]));
    root.querySelector(".couch-series")!.textContent = series.bestOf > 1
      ? `Race ${series.results.length} of best of three · P1 ${series.wins[0]} – ${series.wins[1]} P2` : "";
    root.querySelector<HTMLButtonElement>('[data-act="next"]')!.textContent =
      series.bestOf > 1 ? (seriesOver(series) ? "New regatta" : "Next race") : "Rematch";
    this.sayResult(root);
  }

  private sayResult(root: HTMLElement) {
    this.say(`${root.querySelector(".couch-headline")!.textContent} ${root.querySelector(".couch-series")!.textContent}`);
  }

  private fillTable(root: HTMLElement, rows: (string | number)[][]) {
    const body = root.querySelector("tbody")!;
    body.replaceChildren(...rows.map(([place, player, boat, time, gap]) => {
      const row = document.createElement("tr");
      const cells = [place, `P${Number(player) + 1}`, boat, time, gap];
      cells.forEach((text, i) => {
        const cell = document.createElement(i === 1 ? "th" : "td");
        if (i === 1) {
          cell.scope = "row";
          const swatch = document.createElement("span");
          swatch.className = "couch-dot";
          swatch.style.background = PLAYER_COLOURS[Number(player)];
          cell.append(swatch);
        }
        cell.append(String(text));
        row.append(cell);
      });
      return row;
    }));
  }
}

function controlSummary(id: ControlId) {
  if (id === "keys-left") return "A D steer · W S sheet · Q E hike · C centre";
  if (id === "keys-right") return "← → steer · ↑ ↓ sheet · , . hike · / centre";
  return "Stick steer · RT/LT sheet · LB/RB hike · A centre";
}

const option = (act: string, value: string, label: string, detail: string) =>
  `<button type="button" class="couch-choice" data-act="${act}" data-value="${value}" aria-pressed="false">` +
  `<span class="couch-choice-label">${label}</span><span class="couch-choice-detail">${detail}</span></button>`;

const playerCard = (i: number) => `
  <article class="couch-card" data-card="${i}" style="--player:${PLAYER_COLOURS[i]}">
    <h3><span class="couch-dot" style="background:${PLAYER_COLOURS[i]}"></span>Player ${i + 1}</h3>
    <div class="couch-boat">
      <button type="button" class="couch-arrow" data-act="boat" data-player="${i}" data-step="-1" aria-label="Player ${i + 1}: previous boat">◀</button>
      <span class="couch-boat-swatch" aria-hidden="true"></span>
      <span class="couch-boat-text"><span class="couch-boat-name"></span><span class="couch-boat-sail"></span></span>
      <button type="button" class="couch-arrow" data-act="boat" data-player="${i}" data-step="1" aria-label="Player ${i + 1}: next boat">▶</button>
    </div>
    <button type="button" class="couch-row" data-act="control" data-player="${i}">
      <span>Controls</span><span class="couch-state"></span></button>
    <p class="couch-keys"></p>
    ${(Object.keys(ASSIST_LABELS) as (keyof Assists)[]).map((key) => `
    <button type="button" class="couch-row couch-switch" role="switch" aria-checked="false" data-act="assist" data-player="${i}" data-value="${key}">
      <span>${ASSIST_LABELS[key]}</span><span class="couch-toggle" aria-hidden="true"></span></button>`).join("")}
  </article>`;

const TEMPLATE = `
  <canvas class="couch-canvas" tabindex="-1" aria-hidden="true"></canvas>
  <p class="couch-live" aria-live="polite"></p>
  <button type="button" class="couch-hint" data-act="pause" title="Esc · P · Start">Ⅱ Pause</button>
  <section class="couch-screen" data-screen="setup" aria-labelledby="couch-title">
    <div class="couch-panel couch-setup">
      <header class="couch-head">
        <h2 id="couch-title">Two-player regatta</h2>
        <p>Race a friend on Lane Cove River. You’ll need a keyboard or gamepads to steer.</p>
      </header>
      <div class="couch-group" role="group" aria-label="Mode">
        ${(Object.keys(MODES) as Mode[]).map((mode) => option("mode", mode, MODES[mode].label, MODES[mode].detail)).join("")}
      </div>
      <div class="couch-group" role="group" aria-label="Course">
        ${COURSE_IDS.map((id) => option("course", id, COURSES[id].label, COURSES[id].detail)).join("")}
        <button type="button" class="couch-choice couch-switch" role="switch" aria-checked="true" data-act="gusts">
          <span class="couch-choice-label">Gusts</span><span class="couch-choice-detail couch-state">On</span></button>
      </div>
      <div class="couch-players">${playerCard(0)}${playerCard(1)}</div>
      <p class="couch-note"></p>
      <button type="button" class="couch-button couch-help-toggle" data-act="help" aria-expanded="false" aria-controls="couch-help">Controls and rules</button>
      <div class="couch-help" id="couch-help" hidden>
        <table>
          <thead><tr><th scope="col"></th><th scope="col">Keyboard left</th><th scope="col">Keyboard right</th><th scope="col">Gamepad</th></tr></thead>
          <tbody>
            <tr><th scope="row">Steer</th><td><kbd>A</kbd> <kbd>D</kbd></td><td><kbd>←</kbd> <kbd>→</kbd></td><td>Left stick or d-pad</td></tr>
            <tr><th scope="row">Sheet in / ease</th><td><kbd>W</kbd> <kbd>S</kbd></td><td><kbd>↑</kbd> <kbd>↓</kbd></td><td>RT / LT</td></tr>
            <tr><th scope="row">Hike port / starboard</th><td><kbd>Q</kbd> <kbd>E</kbd></td><td><kbd>,</kbd> <kbd>.</kbd></td><td>LB / RB or right stick</td></tr>
            <tr><th scope="row">Centre rudder</th><td><kbd>C</kbd> or <kbd>Left Shift</kbd></td><td><kbd>/</kbd> or <kbd>Right Shift</kbd></td><td>A</td></tr>
            <tr><th scope="row">Pause</th><td><kbd>Esc</kbd> or <kbd>P</kbd></td><td><kbd>Esc</kbd> or <kbd>P</kbd></td><td>Start or Back</td></tr>
            <tr><th scope="row">Menus</th><td colspan="2">Arrow keys or <kbd>Tab</kbd>, then <kbd>Enter</kbd>; <kbd>Esc</kbd> goes back</td><td>D-pad or stick, A to choose, B back</td></tr>
          </tbody>
        </table>
        <ul>
          <li>Ten seconds to the gun. Be behind the yellow line when it goes; if you are over, sail back behind it and start again.</li>
          <li>Keep every orange mark on your right (to starboard) as you go round it. The pulsing ring and arrow show the next one.</li>
          <li>Finish back through the line. Gusts show as dark patches on the water and give more speed; pale patches are lulls.</li>
          <li>Auto sheet trims the sail, Auto hike moves the sailor to keep the boat flat, Self-centring helm straightens the rudder when you let go. Each player picks their own.</li>
          <li>Numpad keys also work for Keyboard right. Some keyboards cannot register many keys at once: if a key sticks, use a gamepad.</li>
        </ul>
      </div>
      <footer class="couch-actions dialog-actions">
        <button type="button" class="couch-button primary" data-act="start" data-default>Start</button>
        <button type="button" class="couch-button" data-act="close">Back to dock</button>
      </footer>
    </div>
  </section>
  <section class="couch-screen" data-screen="pause" hidden aria-labelledby="couch-pause-title">
    <div class="couch-panel couch-small">
      <h2 id="couch-pause-title">Paused</h2>
      <p class="couch-reason"></p>
      <footer class="couch-actions dialog-actions couch-stack">
        <button type="button" class="couch-button primary" data-act="resume" data-default>Resume</button>
        <button type="button" class="couch-button" data-act="keyboard" hidden>Switch to keyboard and resume</button>
        <button type="button" class="couch-button" data-act="restart">Restart race</button>
        <button type="button" class="couch-button" data-act="setup">Change setup</button>
        <button type="button" class="couch-button" data-act="close">Leave two-player</button>
      </footer>
    </div>
  </section>
  <section class="couch-screen" data-screen="pass" hidden aria-labelledby="couch-pass-title">
    <div class="couch-panel couch-small">
      <h2 id="couch-pass-title">Pass the controls</h2>
      <p class="couch-pass-time"></p>
      <p class="couch-pass-who"></p>
      <p>Player 1's run sails beside you as a ghost.</p>
      <footer class="couch-actions dialog-actions couch-stack">
        <button type="button" class="couch-button primary" data-act="pass-go" data-default>Player 2, go!</button>
        <button type="button" class="couch-button" data-act="setup">Change setup</button>
      </footer>
    </div>
  </section>
  <section class="couch-screen" data-screen="result" hidden aria-labelledby="couch-result-title">
    <div class="couch-panel couch-small">
      <h2 id="couch-result-title" class="couch-headline"></h2>
      <table class="couch-results">
        <thead><tr><th scope="col">Place</th><th scope="col">Player</th><th scope="col">Boat</th><th scope="col">Time</th><th scope="col">Gap</th></tr></thead>
        <tbody></tbody>
      </table>
      <p class="couch-series"></p>
      <footer class="couch-actions dialog-actions couch-stack">
        <button type="button" class="couch-button primary" data-act="next" data-default>Rematch</button>
        <button type="button" class="couch-button" data-act="setup">Change setup</button>
        <button type="button" class="couch-button" data-act="close">Leave two-player</button>
      </footer>
    </div>
  </section>`;
