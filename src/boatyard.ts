import { storageKey } from "./clubhouse/profiles";
import "./boatyard.css";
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
  const cockpit = rig?.cockpit ?? lifeJacket;
  // Lit from the left: the leech and the far end of the hull fall into shade, and the boat sits on its reflection.
  return `<svg aria-hidden="true" viewBox="0 0 64 56">
    <path d="M13 46h38M19 50h24M25 53.5h14" stroke="#fff" stroke-width="1.6" opacity=".45"/>
    <path d="M22 3 17 37h33Q40 15 25 3Z" fill="${sail}" stroke="${edge}" stroke-width="1"/>
    ${rig?.whitePanel ? '<path d="m20 25 23 12H18Z" fill="white"/>' : ""}
    <path d="M25 3Q40 15 50 37h-8Q36 17 25 3Z" fill="#000" opacity=".14"/>
    <path d="m21 14 12-1m-13 13 22-1" stroke="${rig?.battens ?? edge}" stroke-width="1.6"/>
    <path d="M22 1 16.5 40" stroke="#e8eef4" stroke-width="1.6"/>
    <path d="M6 39h50l-6 8H14Z" fill="${cockpit}"/>
    <path d="M6 39h50l-1.6 2.4H7.6Z" fill="#fff" opacity=".85"/>
    <path d="M34 41h22l-6 6H36Z" fill="#000" opacity=".22"/>
  </svg>`;
}

function onDock(boat: FleetBoat) {
  document.querySelector("#current-boat")!.textContent = boat.name + " · " + boat.sail;
}

export function bindBoatyard(initial: FleetBoat, preview: (boat: FleetBoat) => void, choose: (boat: FleetBoat) => void) {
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
