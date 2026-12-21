import { Color, FogExp2, HemisphereLight, Mesh, ShaderMaterial, type PerspectiveCamera, type WebGLRenderer } from "three";
import { Sky } from "three/examples/jsm/objects/Sky.js";
import { experimentalHandling, type Boat } from "./sim/boat";
import type { World } from "./render/world";
import type { BoatView } from "./render/boat";
import type { GpuTimer } from "./render/gpuTimer";
import css from "./studio.css?inline";

type Values = Record<string, number | string>;
const storageKey = "tom-tom.studio.v1";

export function mountStudio(world: World, renderer: WebGLRenderer, camera: PerspectiveCamera,
  timer: GpuTimer | null, freeBoat: () => Boat | null) {
  const host = document.createElement("aside");
  host.toggleAttribute("data-touch", document.body.classList.contains("touch"));
  const root = host.attachShadow({ mode: "open" });
  root.innerHTML = `<style>${css}</style>
    <button id="reopen">Open Studio</button>
    <header><strong>Tom Tom Studio</strong><button id="close" aria-label="Hide studio">×</button></header>
    <small id="stats">Measuring frame time…</small>
    <nav><button id="freeze">Freeze</button><button id="compare">Show original</button><button id="reset">Reset all</button></nav>
    <main></main>
    <footer><select aria-label="Load preset"><option value="">Load preset…</option></select>
    <input id="name" maxlength="48" placeholder="Preset name" aria-label="Preset name">
    <nav><button id="save">Save preset</button><button id="export">Export JSON</button></nav>
    <small role="status">Close to see the full scene</small></footer>`;
  document.body.append(host);
  const get = <T extends HTMLElement = HTMLElement>(selector: string) => root.querySelector<T>(selector)!;
  root.addEventListener("keydown", event => {
    if ((event as KeyboardEvent).code !== "Backquote") event.stopPropagation();
  });
  const defaults: Values = {};
  const edits: Values = {};
  const fields = new Map<string, (value: number | string) => void>();
  let original = false;
  let frozen = false;
  let section: HTMLDetailsElement;
  function group(title: string) {
    section = document.createElement("details");
    section.open = !fields.size;
    const summary = document.createElement("summary");
    summary.textContent = title;
    const reset = document.createElement("button");
    reset.textContent = "Reset";
    const container = section;
    reset.onclick = event => {
      event.preventDefault();
      for (const row of container.querySelectorAll<HTMLInputElement>("input")) edits[row.name] = defaults[row.name];
      apply(false);
    };
    summary.append(reset);
    section.append(summary);
    get("main").append(section);
  }
  function field(key: string, initial: number | Color, update: (n: number) => void, min = 0, max = 2, step = .01) {
    const label = document.createElement("label");
    const input = document.createElement("input");
    const output = document.createElement("output");
    input.name = key;
    input.setAttribute("aria-label", key);
    input.type = typeof initial === "number" ? "range" : "color";
    Object.assign(input, { min, max, step });
    defaults[key] = edits[key] = typeof initial === "number" ? initial : "#" + initial.getHexString();
    const base = initial instanceof Color ? initial.clone() : null;
    fields.set(key, value => {
      input.value = String(value);
      output.value = input.value;
      if (initial instanceof Color && base) {
        if (value === defaults[key]) initial.copy(base);
        else initial.set(String(value));
      } else update(Number(value));
    });
    input.oninput = () => {
      edits[key] = input.type === "color" ? input.value : input.valueAsNumber;
      fields.get(key)!(edits[key]);
      timer?.reset();
    };
    label.append(key, input, output);
    section.append(label);
  }
  function apply(before: boolean) {
    original = before;
    for (const [key, write] of fields) write((before ? defaults : edits)[key]);
    get<HTMLDivElement>("main").inert = before;
    get<HTMLButtonElement>("#save").disabled = before;
    get<HTMLButtonElement>("#export").disabled = before;
    get("#compare").textContent = before ? "Show edits" : "Show original";
    timer?.reset();
  }

  const { scene, sun } = world;
  const sky = scene.children.find(o => o instanceof Sky);
  const ambient = scene.children.find(o => o instanceof HemisphereLight)!;
  const water = scene.children.find(o => o instanceof Mesh && o.material instanceof ShaderMaterial && o.material.uniforms.wakeMap) as Mesh;
  const material = water.material as ShaderMaterial;
  const u = material.uniforms;
  group("River");
  let waveScale = 1;
  field("Wave height", 1, n => waveScale = n);
  for (const [name, key] of [["Deep water", "subsurface"], ["Horizon", "horizon"], ["Bank reflection", "bankReflection"]]) {
    field(name, u[key].value, () => {});
  }
  // Add multipliers only when Studio is mounted. Keep the shipping shader unchanged.
  function multiplier(label: string, id: string, expression: string, match = expression) {
    if (!material.fragmentShader.includes(match)) throw Error("Missing water expression: " + expression);
    material.fragmentShader = "uniform float " + id + ";\n" +
      material.fragmentShader.replace(match, match.replace(expression, "(" + expression + " * " + id + ")"));
    u[id] = { value: 1 };
    field(label, 1, n => u[id].value = n);
  }
  multiplier("Ripples", "studioRipples", "(0.36 + 0.22 * catspaw)");
  multiplier("Sparkle", "studioSparkle", "glitter * shadow");
  multiplier("Reflections", "studioReflection", "F_Schlick(0.0204, 1.0, facing)");
  group("Wind & foam");
  multiplier("Gust contrast", "studioGust", "(gustRange > 0.0 ? 0.34 : 0.21)");
  multiplier("Lull contrast", "studioLull", "0.34 * lull");
  multiplier("Whitecaps", "studioCap", "cap * 0.82");
  multiplier("Wake", "studioWake", "wake", " + wake,");
  material.needsUpdate = true;

  group("Light");
  let azimuth = world.lighting.azimuth, elevation = world.lighting.elevation;
  function moveSun() {
    const az = azimuth * Math.PI / 180, el = elevation * Math.PI / 180;
    world.lighting.direction.set(Math.sin(az) * Math.cos(el), Math.sin(el), -Math.cos(az) * Math.cos(el));
    if (sky) sky.material.uniforms.sunPosition.value.copy(world.lighting.direction);
  }
  field("Sun bearing", azimuth, n => { azimuth = n; moveSun(); }, 0, 360, .1);
  field("Sun elevation", elevation, n => { elevation = n; moveSun(); }, 0, 90, .1);
  field("Exposure", renderer.toneMappingExposure, n => renderer.toneMappingExposure = n, .05, 2);
  field("Sun colour", sun.color, () => {});
  field("Sun intensity", sun.intensity, n => sun.intensity = n, 0, 8);
  field("Fill light", ambient.intensity, n => ambient.intensity = n, 0, 5);
  field("Environment", scene.environmentIntensity, n => scene.environmentIntensity = n, 0, 3);
  group("Atmosphere");
  if (scene.fog instanceof FogExp2) {
    const fog = scene.fog;
    field("Haze colour", fog.color, () => {});
    field("Haze density", fog.density, n => fog.density = n, 0, .01, .00001);
  }
  if (sky) {
    const skyU = sky.material.uniforms;
    for (const [key, max] of [["turbidity", 20], ["rayleigh", 5], ["cloudCoverage", 1], ["cloudDensity", 1]] as const) {
      field(key, skyU[key].value, n => skyU[key].value = n, 0, max);
    }
  }
  group("Sabot");
  let hull = .5, sail = .62, previous: BoatView | undefined;
  field("Hull roughness", .5, n => { hull = n; previous = undefined; }, 0, 1);
  field("Sail roughness", .62, n => { sail = n; previous = undefined; }, 0, 1);
  group("Camera");
  let smoothing = 1;
  field("Follow speed", 1, n => smoothing = n, .1, 3);
  let up = 0, back = 0;
  field("Field of view", camera.fov, n => { camera.fov = n; camera.updateProjectionMatrix(); }, 30, 95, 1);
  field("Height", 0, n => up = n, -2, 6, .1);
  field("Distance", 0, n => back = n, -4, 12, .1);
  group("Handling · free sail only");
  const handling = { acceleration: 1, drag: 1, helm: 1, spill: 48 };
  field("Acceleration", 1, n => handling.acceleration = n, .2, 3);
  field("Drag response", 1, n => handling.drag = n, .2, 3);
  field("Rudder", 1, n => handling.helm = n, .2, 2);
  field("Capsize angle", 48, n => handling.spill = n, 25, 70, 1);

  const status = get("[role=status]");
  const select = get<HTMLSelectElement>("select");
  const name = get<HTMLInputElement>("#name");
  const presets = new Map<string, Values>();
  try {
    const data = JSON.parse(localStorage.getItem(storageKey) ?? "{}");
    for (const [key, preset] of Object.entries(data)) {
      if (!preset || typeof preset !== "object") continue;
      const values = preset as Values;
      const valid = [...root.querySelectorAll<HTMLInputElement>("main input")].every(input => {
        const v = values[input.name];
        return input.type === "color" ? typeof v === "string" && /^#[a-f0-9]{6}$/i.test(v)
          : typeof v === "number" && v >= Number(input.min) && v <= Number(input.max);
      });
      if (valid) presets.set(key, values);
    }
  } catch { status.textContent = "Could not read local presets"; }
  function refresh() {
    select.length = 1;
    for (const key of presets.keys()) select.add(new Option(key, key));
  }
  refresh();
  select.onchange = () => {
    const preset = presets.get(select.value);
    if (!preset) return;
    name.value = select.value;
    for (const key of fields.keys()) edits[key] = preset[key];
    apply(false);
    select.value = "";
    status.textContent = "Loaded " + name.value;
  };
  get("#save").onclick = () => {
    const key = name.value.trim();
    if (!key) return name.focus();
    if (presets.has(key) && !confirm("Replace " + key + "?")) return;
    const snapshot = { ...edits };
    try {
      localStorage.setItem(storageKey, JSON.stringify({ ...Object.fromEntries(presets), [key]: snapshot }));
      presets.set(key, snapshot);
      refresh();
      status.textContent = "Saved " + key;
    } catch { status.textContent = "Storage unavailable. Export JSON instead."; }
  };
  get("#export").onclick = () => {
    const link = document.createElement("a");
    link.download = (name.value.trim() || "tom-tom") + ".json";
    link.href = URL.createObjectURL(new Blob([JSON.stringify(edits, null, 2)], { type: "application/json" }));
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 1000);
  };
  get("#reset").onclick = () => { Object.assign(edits, defaults); apply(false); };
  get("#compare").onclick = () => apply(!original);
  get("#freeze").onclick = () => {
    frozen = !frozen;
    get("#freeze").textContent = frozen ? "Resume" : "Freeze";
  };
  function toggle() {
    const collapsed = host.toggleAttribute("data-collapsed");
    if (collapsed && frozen) get("#freeze").click();
  }
  get("#close").onclick = toggle;
  get("#reopen").onclick = toggle;
  apply(false);
  let start = performance.now(), frames = 0;
  return {
    toggle,
    get waveScale() { return waveScale; },
    get smoothing() { return smoothing; },
    styleBoat(view: BoatView) {
      if (previous === view) return;
      previous = view;
      view.group.traverse(o => {
        if (o instanceof Mesh && o.material.map === view.hullMap) o.material.roughness = hull;
      });
      view.sail.mesh.material.roughness = sail;
    },
    get frozen() { return frozen; },
    preparePhysics() {
      const boat = freeBoat();
      if (boat) experimentalHandling.set(boat, handling);
    },
    cameraOffset() { camera.translateY(up); camera.translateZ(back); },
    sample(now: number) {
      frames++;
      if (now - start < 500) return;
      get("#stats").textContent = Math.round(frames * 1000 / (now - start)) + " FPS  ·  GPU " +
        (timer?.average()?.toFixed(2) ?? "—") + " ms";
      frames = 0;
      start = now;
    },
  };
}
