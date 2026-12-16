import { storageKey } from "./clubhouse/profiles";
import "./boatyard.css";
import { inkFor } from "./render/sabot/colour";
import { drawTomTomDecal } from "./render/sabot/textures";
import { FLEET, fleetBoat, liveryKey, TOM_TOM, type FleetBoat } from "./sim/fleet";

const key = storageKey("tom-tom-boat");
export function savedBoat() {
  try { return fleetBoat(localStorage.getItem(key)); }
  catch { return TOM_TOM; }
}

// A miniature Sabot in the same colours as the rig, cockpit and PFD on the water.
function badge(boat: FleetBoat) {
  const { sail, lifeJacket, rig, nameColour } = boat.livery;
  const edge = rig?.ink ?? nameColour;
  return `<svg aria-hidden="true" viewBox="0 0 48 48" stroke-width="2">
    <path d="M14 2 9 34h31Q29 13 17 2Z" fill="${sail}"/>
    ${rig?.whitePanel ? '<path d="m13 21 20 11H11" stroke="none" fill="white"/>' : ""}
    <path d="m13 12 11-1m-5 12 13-1" stroke="${rig?.battens ?? edge}"/>
    <path d="M3 37h42l-5 7H10Z" fill="${rig?.cockpit ?? lifeJacket}"/>
    <path d="M10 37h23" stroke="white" stroke-width="1.4"/>
  </svg>`;
}

// The dock uses a static side elevation, so the 3D scene can sleep until launch.
function bindDock() {
  const title = document.querySelector<HTMLCanvasElement>("#dock-title")!;
  const ctx = title.getContext("2d")!;
  ctx.translate(title.width / 2, title.height / 2);
  drawTomTomDecal(ctx, 7000, .93);
  const profile = document.querySelector<SVGSVGElement>("#dock-boat")!;
  profile.querySelector("#dock-badge")!.setAttribute("href", title.toDataURL());
  const name = profile.querySelector<SVGTextElement>("#dock-name")!;
  return (boat: FleetBoat) => {
    const tom = boat === TOM_TOM;
    const { rig, sail, hull, nameColour } = boat.livery;
    const ink = tom ? "#163c7f" : rig?.ink ?? inkFor(sail);
    const style = profile.style;
    style.setProperty("--cloth", tom ? "url(#dock-cloth)" : sail);
    style.setProperty("--numbers", ink);
    style.setProperty("--battens", rig?.battens ?? (tom ? "#7d959f" : ink));
    style.setProperty("--tape", rig ? "3" : ".85");
    style.setProperty("--seams", tom ? "#7d959f" : rig?.darkSeams ? "#263341" : ink);
    style.setProperty("--foot", tom ? "#174897" : rig?.foot ?? rig?.battens ?? nameColour);
    style.setProperty("--hull", tom ? "#f6f5eb" : hull);
    style.setProperty("--rail", tom ? "#a57240" : rig?.cockpit ?? nameColour);
    profile.querySelector("#dock-panel")!.toggleAttribute("hidden", !rig?.whitePanel);
    profile.querySelector("#dock-tom")!.toggleAttribute("hidden", !tom);
    profile.querySelectorAll(".dock-number").forEach(n => n.textContent = boat.sail);
    name.textContent = tom ? "" : boat.name;
    name.setAttribute("fill", nameColour);
    document.querySelector("#current-boat")!.textContent = boat.name + " · " + boat.sail;
    profile.classList.add("painted");
  };
}

export function bindBoatyard(initial: FleetBoat, preview: (boat: FleetBoat) => void, choose: (boat: FleetBoat) => void) {
  const onDock = bindDock();
  const dialog = document.querySelector<HTMLDialogElement>("#boatyard")!;
  const open = document.querySelector<HTMLButtonElement>("#choose-boat")!;
  const list = dialog.querySelector<HTMLElement>("#fleet-list")!;
  const confirm = dialog.querySelector<HTMLButtonElement>("#fleet-confirm")!;
  const fleet = [TOM_TOM, ...FLEET.filter(b => b !== TOM_TOM).sort((a, b) => a.name.localeCompare(b.name, "en-AU") || a.sail.localeCompare(b.sail))];
  let selected = initial;
  let index = fleet.indexOf(selected);
  const buttons = fleet.map((boat, i) => {
    const button = document.createElement("button");
    button.innerHTML = badge(boat) + "<span></span><small></small>";
    button.querySelector("span")!.textContent = boat.name;
    button.querySelector("small")!.textContent = boat.sail;
    button.onclick = () => show(i);
    list.append(button);
    return button;
  });

  function show(i: number, focus = false) {
    index = (i + fleet.length) % fleet.length;
    const boat = fleet[index];
    buttons.forEach((b, j) => {
      b.setAttribute("aria-pressed", String(index === j));
      b.tabIndex = index === j ? 0 : -1;
    });
    const active = buttons[index];
    if (focus) active.focus({ preventScroll: true });
    active.scrollIntoView({ block: "nearest" });
    dialog.querySelector("#fleet-count")!.textContent = (index + 1) + " / " + fleet.length;
    dialog.querySelector(".boat-name strong")!.textContent = boat.name;
    dialog.querySelector(".boat-name span")!.textContent = boat.sail + (document.querySelector<HTMLSelectElement>("#assist")!.value !== "fun" ? " · Solo" : " · Two sailors");
    preview(boat);
  }

  // A rotation can change the number of columns and move the chosen boat off screen.
  new ResizeObserver(() => {
    if (dialog.open) buttons[index].scrollIntoView({ block: "nearest" });
  }).observe(list);

  onDock(selected);
  open.onclick = () => {
    document.body.classList.add("choosing");
    dialog.showModal();
    show(fleet.indexOf(selected), true);
  };
  function finish(save: boolean) {
    const changed = save && selected !== fleet[index];
    if (changed) {
      selected = fleet[index];
      try { localStorage.setItem(key, liveryKey(selected)); } catch { /* Keep the session choice. */ }
      onDock(selected);
    }
    document.body.classList.remove("choosing");
    dialog.close();
    if (changed) choose(selected);
    else preview(selected);
    open.focus({ preventScroll: true });
  }
  dialog.oncancel = event => { event.preventDefault(); finish(false); };
  dialog.querySelector<HTMLButtonElement>("#fleet-back")!.onclick = () => finish(false);
  dialog.querySelector<HTMLButtonElement>("#fleet-prev")!.onclick = () => show(index - 1);
  dialog.querySelector<HTMLButtonElement>("#fleet-next")!.onclick = () => show(index + 1);
  confirm.onclick = () => finish(true);
  dialog.onkeydown = e => {
    e.stopPropagation();
    if (e.altKey || e.metaKey || e.ctrlKey) return;
    const columns = buttons[0].offsetTop === buttons[1].offsetTop ? 2 : 1;
    const delta: Record<string, number> = { ArrowRight: 1, ArrowLeft: -1, ArrowDown: columns, ArrowUp: -columns };
    if (Object.hasOwn(delta, e.key)) show(index + delta[e.key], true);
    else if (e.key === "Home" || e.key === "End") show(e.key === "Home" ? 0 : -1, true);
    else if (e.key === "Enter" && list.contains(e.target as Node)) finish(true);
    else return;
    e.preventDefault();
  };
  return dialog;
}
