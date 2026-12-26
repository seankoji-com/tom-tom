// A floating chevron and distance over what the sailor is sailing for: the start line, the next mark or the
// finish line. Drawn by the page over the picture, so it stays crisp and costs the GPU nothing to speak of.
import { Group, Vector3, type Camera, type Scene } from "three";
import { courseMark, finishLine, lineCentre, markPoint, type Boat } from "../sim/boat";
import { toWorld } from "./frame";

/** Height of the chevron's tip above the water, metres, before it grows with distance. */
const TIP = 2.4;

/** Where the chevron points for a boat: the line before the start and after the last mark, the next mark otherwise. */
export function arrowTarget(boat: Pick<Boat, "phase" | "course" | "leg">) {
  if (boat.phase === 0) return lineCentre();
  if (boat.phase === 2) return finishLine(boat.course).centre;
  return markPoint(courseMark(boat));
}

export function createTargetArrow(scene: Scene) {
  /** Where the chevron stands in the scene; the tag on the page follows it. */
  const group = new Group();
  group.name = "target-arrow";
  group.visible = false;
  scene.add(group);
  const tag = document.createElement("div");
  tag.id = "target-tag";
  tag.className = "hud";
  tag.setAttribute("aria-hidden", "true");
  tag.hidden = true;
  tag.innerHTML = '<span></span><svg viewBox="0 0 28 18"><path d="M3 3L14 14L25 3"/></svg>';
  document.body.append(tag);
  const distance = tag.querySelector("span")!;
  const at = new Vector3();
  // The boxes the tag must not slide under (the chart, then the steering cue below it on small screens) and the
  // tag's size, read only when one of them changes, not every frame.
  const panels = [...document.querySelectorAll("#minimap, #bearing")];
  let boxes: DOMRect[] = [];
  let width = 0, height = 0;
  const measure = () => { boxes = panels.map(panel => panel.getBoundingClientRect()); };
  const resized = new ResizeObserver(measure);
  panels.forEach(panel => resized.observe(panel));
  addEventListener("resize", () => { measure(); width = 0; });
  return {
    group,
    /** Shows the chevron over `target` (sim metres) with its distance from `from`, or hides it for null. */
    update(target: { x: number; z: number } | null, camera: Camera, time: number, from?: { x: number; z: number }) {
      group.visible = target !== null;
      if (!target) {
        tag.hidden = true;
        return;
      }
      toWorld(target.x, target.z, 0, group.position);
      // Higher for a far mark, so it stays clear of the buoy and its flag, and bobs gently.
      group.position.y = TIP + Math.min(6, camera.position.distanceTo(group.position) / 40) + 0.12 * Math.sin(time * 2.4);
      camera.updateMatrixWorld();
      at.copy(group.position).project(camera);
      tag.hidden = !(at.z > 0 && at.z < 1 && Math.abs(at.x) < 0.94 && Math.abs(at.y) < 0.8);
      if (tag.hidden) return;
      const text = from ? Math.ceil(Math.hypot(target.x - from.x, target.z - from.z)) + " m" : "";
      if (distance.textContent !== text) {
        distance.textContent = text;
        width = 0;
      }
      if (!width) ({ offsetWidth: width, offsetHeight: height } = tag);
      const x = ((1 + at.x) * innerWidth) / 2;
      let y = ((1 - at.y) * innerHeight) / 2;
      for (const box of boxes)
        if (box.width && x + width / 2 > box.left && x - width / 2 < box.right && y > box.top && y - height < box.bottom)
          y = box.bottom + height + 4;
      tag.style.transform = `translate(${x}px, ${y}px) translate(-50%, -100%)`;
    },
  };
}
