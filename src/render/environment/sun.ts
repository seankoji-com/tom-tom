// Time of day: where the sun really is over the Lane Cove River in mid-December, and the
// light, haze and water colours that go with it. Chosen with `?time=morning|afternoon|evening`.
import { Vector3 } from "three";

export type TimeOfDay = "morning" | "afternoon" | "evening";

/** The club, close enough for sun angles. */
const LATITUDE = -33.836;
const LONGITUDE = 151.169;
/** 15 December; Sydney is on daylight time (UTC+11). */
const DAY_OF_YEAR = 349;
const UTC_OFFSET = 11;

/** Sun bearing (degrees clockwise from true north) and elevation at a local clock time in hours. */
export function sunPosition(clockHours: number, latitude = LATITUDE, longitude = LONGITUDE, dayOfYear = DAY_OF_YEAR, utcOffset = UTC_OFFSET) {
  const rad = Math.PI / 180;
  // NOAA general solar position equations.
  const year = ((2 * Math.PI) / 365) * (dayOfYear - 1 + (clockHours - 12) / 24);
  const equationOfTime = 229.18 * (0.000075 + 0.001868 * Math.cos(year) - 0.032077 * Math.sin(year) - 0.014615 * Math.cos(2 * year) - 0.040849 * Math.sin(2 * year));
  const declination =
    0.006918 - 0.399912 * Math.cos(year) + 0.070257 * Math.sin(year) - 0.006758 * Math.cos(2 * year) + 0.000907 * Math.sin(2 * year) -
    0.002697 * Math.cos(3 * year) + 0.00148 * Math.sin(3 * year);
  const solarMinutes = clockHours * 60 + equationOfTime + 4 * longitude - 60 * utcOffset;
  const hourAngle = (solarMinutes / 4 - 180) * rad;
  const lat = latitude * rad;
  const elevation = Math.asin(Math.sin(lat) * Math.sin(declination) + Math.cos(lat) * Math.cos(declination) * Math.cos(hourAngle));
  const azimuth = Math.atan2(Math.sin(hourAngle), Math.cos(hourAngle) * Math.sin(lat) - Math.tan(declination) * Math.cos(lat)) + Math.PI;
  return { azimuth: ((azimuth / rad) % 360 + 360) % 360, elevation: elevation / rad };
}

export interface Lighting {
  time: TimeOfDay;
  /** Local clock time in hours (AEDT). */
  clock: number;
  azimuth: number;
  elevation: number;
  /** Unit vector toward the sun in Three space (+X east, +Y up, −Z north). */
  direction: Vector3;
  sunColour: number;
  sunIntensity: number;
  skyColour: number;
  groundColour: number;
  hemisphere: number;
  exposure: number;
  /** Haze colour as it appears on screen at the horizon, and its density for FogExp2. */
  haze: number;
  hazeDensity: number;
  turbidity: number;
  rayleigh: number;
  mie: number;
  /** Far-water colour and the colour under the surface. */
  waterHorizon: number;
  waterBody: number;
  /** Open-sky light on the shaded side of scenery, and the gain on its sunlit side (see environment/build.ts). */
  sceneryFill: number;
  sceneryGain: number;
  /** How strongly house windows glow, 0–1. */
  windowGlow: number;
}

const LOOKS: Record<TimeOfDay, Omit<Lighting, "time" | "azimuth" | "elevation" | "direction">> = {
  morning: {
    clock: 9, sunColour: 0xfff0d8, sunIntensity: 2.5, skyColour: 0xcfe4ff, groundColour: 0x3a5258, hemisphere: 0.62,
    exposure: 0.55, haze: 0xbfd4e2, hazeDensity: 0.00058, turbidity: 3.6, rayleigh: 1.5, mie: 0.005,
    waterHorizon: 0x8fa9b2, waterBody: 0x566a58, windowGlow: 0, sceneryFill: 0.85, sceneryGain: 1.3,
  },
  afternoon: {
    clock: 15.5, sunColour: 0xfff1dc, sunIntensity: 2.6, skyColour: 0xcfe6ff, groundColour: 0x34505a, hemisphere: 0.6,
    exposure: 0.66, haze: 0xafd9ee, hazeDensity: 0.00052, turbidity: 2.4, rayleigh: 2.1, mie: 0.004,
    waterHorizon: 0x80adc4, waterBody: 0x287e87, windowGlow: 0, sceneryFill: 0.85, sceneryGain: 1.3,
  },
  evening: {
    clock: 19.25, sunColour: 0xffb574, sunIntensity: 2.3, skyColour: 0xb9c6e6, groundColour: 0x4a4650, hemisphere: 0.5,
    exposure: 0.6, haze: 0xd9b9a2, hazeDensity: 0.00066, turbidity: 6, rayleigh: 2.2, mie: 0.006,
    waterHorizon: 0x9a9aa6, waterBody: 0x4f5a55, windowGlow: 0.85, sceneryFill: 0.7, sceneryGain: 1.25,
  },
};

export function parseTime(value: string | null): TimeOfDay {
  return value === "morning" || value === "evening" ? value : "afternoon";
}

export function lightingFor(time: TimeOfDay): Lighting {
  const look = LOOKS[time];
  const { azimuth, elevation } = sunPosition(look.clock);
  const az = (azimuth * Math.PI) / 180;
  const el = (elevation * Math.PI) / 180;
  const direction = new Vector3(Math.sin(az) * Math.cos(el), Math.sin(el), -Math.cos(az) * Math.cos(el));
  return { time, azimuth, elevation, direction, ...look };
}
