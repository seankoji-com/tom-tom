import { Vector3, type PerspectiveCamera } from "three";
import type { BoatView } from "./boat";
import { boomWord } from "../coach/manoeuvre";
import type { RaceState } from "../sim/race";
import { clamp, difference } from "../sim/math";
import { BOOM_LEN, BOOM_Y, MAST_Z } from "./sabot/dims";
import { createFastPace } from "./pace-guide";

/**
 * On a touch screen, the word beside the player's rig when the coach is on and there is something to do: what to
 * do with the sheet, above the end of the boom (the keyboard HUD says it on its sheet gauge instead). Also marks
 * the speed readouts while a fast reach lasts. Positions are in CSS pixels.
 */
export function createSailGuide() {
  const svg = document.querySelector<SVGSVGElement>("#sail-guide")!;
  const action = svg.querySelector("#trim-action")!;
  const text = action.querySelector("text")!;
  const p = new Vector3();
  const fastPace = createFastPace();
  const card = document.querySelector("#speed-card")!;

  return (race: RaceState, view: BoatView, camera: PerspectiveCamera, _time: number, started: boolean,
    visible: boolean, coach: boolean) => {
    const { boat } = race;
    svg.style.display = visible ? "" : "none";
    const width = innerWidth, height = innerHeight;
    const scale = clamp(Math.min(width / 1150, height / 760), 0.76, 2.2);
    const enabled = visible && !document.body.classList.contains("feel");
    if (enabled) camera.updateMatrixWorld();
    const fast = fastPace(boat, enabled && started && coach);
    card.classList.toggle("fast", fast);
    // The wind clock builds its speed readout on the first HUD update.
    document.querySelector("#windclock .speedo")?.classList.toggle("fast", fast);
    const word = enabled && started && coach && document.body.classList.contains("touch") ? boomWord(race) : null;
    action.setAttribute("display", word ? "inline" : "none");
    if (!word) return;
    const side = difference(boat.heading, boat.from) < 0 ? -1 : 1;
    view.rig.updateWorldMatrix(true, false);
    p.set(Math.sin(boat.boom) * BOOM_LEN, BOOM_Y, MAST_Z + Math.cos(boat.boom) * BOOM_LEN)
      .applyMatrix4(view.rig.matrixWorld).project(camera);
    const endX = (1 + p.x) * width / 2, endY = (1 - p.y) * height / 2;
    // Beside the boom's end, on its outboard side, and kept on screen on phones.
    const cx = clamp(endX + side * 70 * scale, 51 * scale, width - 51 * scale);
    const cy = clamp(endY - 60 * scale, 30 * scale, height - 30 * scale);
    action.setAttribute("transform", `translate(${cx} ${cy}) scale(${scale})`);
    if (text.textContent !== word) text.textContent = word;
  };
}
