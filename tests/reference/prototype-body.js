const radians = value => value * Math.PI / 180;
const degrees = value => value * 180 / Math.PI;
const clamp = (value, low, high) => Math.max(low, Math.min(high, value));
const mix = (a, b, t) => a + (b - a) * t;
const wrap = value => (value % 360 + 360) % 360;
const difference = (a, b) => wrap(a - b + 180) - 180;
const compassPoints = ["N","NE","E","SE","S","SW","W","NW"];
const compassPoint = heading => compassPoints[Math.round(wrap(heading) / 45) % compassPoints.length];
const windArrowAngle = (from, cameraHeading) => wrap(from + 180 - cameraHeading);
const approach = (value, target, rate, dt) => mix(value, target, 1 - Math.exp(-rate * dt));
const unit = heading => ({ x: Math.sin(radians(heading)), z: Math.cos(radians(heading)) });
const bearingTo = (x, z, point) => wrap(degrees(Math.atan2(point.x - x, point.z - z)));
const bearingText = value => String(Math.round(wrap(value)) % 360).padStart(3, "0") + "°";
const distance = (x, z, point) => Math.hypot(point.x - x, point.z - z);
const steadyWind = { speed: 9, from: 30 };
const courseHeading = 85;
const courseForward = unit(courseHeading);
const courseStarboard = { x: courseForward.z, z: -courseForward.x };
const startLine = { along: 12, halfWidth: 7.5 };
const markAlong = 36;
const markAcross = 6.5;
const rivalEntries = [
  { number: "7102", colour: "#246986", lane: -5.8, pace: .87 },
  { number: "7128", colour: "#ba5742", lane: 2.7, pace: .95 },
  { number: "7164", colour: "#597e51", lane: 4.8, pace: 1.01 }
];
function coursePoint(along, across = 0) {
  return { x: courseForward.x * along + courseStarboard.x * across,
    z: courseForward.z * along + courseStarboard.z * across };
}

function coursePosition(boat) {
  return { along: boat.x * courseForward.x + boat.z * courseForward.z,
    across: boat.x * courseStarboard.x + boat.z * courseStarboard.z };
}
function windwardSide(boat) { return boat.tack === "port" ? -1 : 1; }
function makeBoat(entry = null) {
  const lane = entry?.lane ?? -1.7;
  const origin = coursePoint(entry ? .6 : 0, lane);
  const opening = courseHeading - steadyWind.from;
  return { ...origin, heading: courseHeading, steer: 0, weight: -.42, fore: 0,
    heel: 0, speed: 1.75, time: 0, phase: 0, roundStep: 0, lane, entry, finishTime: null,
    wind: steadyWind.speed, from: steadyWind.from,
    sheet: sheetForWind(opening), sheetLoad: .32, boom: boomAngle(sheetForWind(opening)), trimState: "drawing",
    tack: "port", boardRaised: false, board: 0, leeway: 0,
    drive: 0.8, spill: 0, recover: 0, finished: false, wake: [], wakeClock: 0 };
}
function raceTarget(boat) {
  if (boat.phase === 0) return coursePoint(startLine.along + 2, boat.lane);
  if (boat.phase === 2) return coursePoint(startLine.along - 2, clamp(boat.lane + 3, -5.5, 5.5));
  const offset = boat.entry ? boat.lane * .10 : 0;
  if (boat.roundStep === 0) return coursePoint(markAlong - 3, markAcross - 3.6 + offset);
  if (boat.roundStep === 1) return coursePoint(markAlong + 4.4, markAcross - 2.6 + offset);
  return coursePoint(markAlong + 5, markAcross + 4 + offset);
}
function checkRaceProgress(boat, before, dt) {
  const after = coursePosition(boat);
  const crossedOut = before.along < startLine.along && after.along >= startLine.along;
  const crossedIn = before.along > startLine.along && after.along <= startLine.along;
  if (crossedOut || crossedIn) {
    const fraction = (startLine.along - before.along) / (after.along - before.along);
    const within = Math.abs(mix(before.across,after.across,fraction)) <= startLine.halfWidth;
    if (!within && ((boat.phase === 0 && crossedOut) || (boat.phase === 2 && crossedIn))) {
      return "You missed the line. Cross between the two line marks.";
    }
    if (within && boat.phase === 0 && crossedOut) {
      boat.phase = 1;
      return "Started! Keep the orange mark to starboard.";
    }
    if (within && boat.phase === 1 && crossedIn) return "Round the orange mark before finishing.";
    if (within && boat.phase === 2 && crossedIn) {
      boat.finished = true;
      boat.finishTime = boat.time - dt * (1 - fraction);
      return "Finished!";
    }
  }
  if (boat.phase !== 1) return "";
  const abeam = after.across - markAcross;
  const markDistance = Math.hypot(after.along-markAlong,abeam);
  const near = markDistance < 10;
  if (boat.roundStep > 0 && markDistance < 1.15) {
    boat.roundStep = 0;
    return "Keep clear of the mark and round it again.";
  }
  if (near && boat.roundStep === 0 && after.along >= markAlong - 5 &&
      after.along <= markAlong && abeam < -1.45) {
    boat.roundStep = 1;
  } else if (near && boat.roundStep === 1 && after.along > markAlong + 2.5 && abeam < .6) {
    boat.roundStep = 2;
    return "Turn to starboard round the mark.";
  } else if (near && boat.roundStep === 2 && after.along > markAlong + 1.6 && abeam > 1.7) {
    boat.phase = 2;
    return "Mark rounded. Finish through the start line.";
  }
  return "";
}
function raceProgress(boat) {
  if (boat.finished) return 3;
  const { along } = coursePosition(boat);
  if (boat.phase === 0) return clamp(along / startLine.along, -.4, .98);
  if (boat.phase === 1) return 1 + boat.roundStep * .22 + .34 * clamp((along-startLine.along)/(markAlong-startLine.along),0,1);
  return 2 + .98 * clamp((markAlong+5-along)/(markAlong+5-startLine.along),0,1);
}
function tackForWind(from, heading, current) {
  // Wait until wind has crossed decisively, including across the stern.
  const side = Math.sin(radians(difference(from, heading)));
  return Math.abs(side) < .18 ? current : side < 0 ? "port" : "starboard";
}
function sheetForWind(offWind) {
  return clamp(.14 + (offWind - 45) * .0083, .09, .96);
}
const boomAngle = sheet => radians(9 + sheet * 74);
function moveSheet(boat, command, dt) {
  const rate = command < 0 ? .64 / (1 + 1.8 * boat.sheetLoad) : .50 + boat.sheetLoad * .34;
  boat.sheet = clamp(boat.sheet + command * rate * dt, 0, 1);
}
function sailForWind(boat, offWind, wind, dt) {
  const pointOfSail = clamp((offWind - 40) / 32, 0, 1) * (1 - .38 * clamp((offWind - 104) / 76, 0, 1));
  const trimError = boat.sheet - sheetForWind(offWind);
  const eased = clamp((trimError - .035) / .34, 0, 1);
  const overtrimmed = clamp((-trimError - .08) / .33, 0, 1);
  const drive = pointOfSail * (1 - .88 * eased) * (1 - .54 * overtrimmed);
  const pressure = pointOfSail * (1 - .96 * eased) * (1 + .32 * overtrimmed);
  const load = clamp(pressure * (wind.speed / 13.2) ** 1.7 * (1.13 - .35 * boat.sheet), 0, 1);
  boat.sheetLoad = approach(boat.sheetLoad, load, 4.3, dt);
  boat.trimState = offWind < 43 ? "into wind" : eased > .28 ? "flapping" : overtrimmed > .24 ? "tight" : "drawing";
  return { drive, pressure };
}
function resetToCourse(boat) {
  const returning = boat.phase === 2;
  const reset = boat.phase === 0 ? coursePoint(0,boat.lane) :
    returning ? coursePoint(markAlong - 2,markAcross + 4) : coursePoint(markAlong - 12,markAcross - 3.6);
  boat.x = reset.x;
  boat.z = reset.z;
  boat.heading = wrap(courseHeading + (returning ? 180 : 0));
  if (boat.phase === 1) boat.roundStep = 0;
  boat.speed = 1.25;
  boat.tack = tackForWind(boat.from, boat.heading, boat.tack);
  boat.weight = windwardSide(boat) * .42;
  boat.fore = 0;
  boat.heel = 0;
  boat.steer = 0;
  boat.sheet = sheetForWind(Math.abs(difference(boat.from, boat.heading)));
  boat.sheetLoad = .25;
  boat.boom = Math.sign(difference(boat.heading, boat.from)) * boomAngle(boat.sheet);
  boat.trimState = "drawing";
  boat.leeway = 0;
  boat.wake.length = 0;
}
function updateBoat(boat, input, dt) {
  if (boat.finished) return "";
  boat.time += dt;
  if (boat.recover > 0) {
    boat.recover -= dt;
    boat.speed = approach(boat.speed, 0.2, 3, dt);
    if (boat.recover <= 0) {
      resetToCourse(boat);
      boat.spill = 0;
      return "Back afloat. Rejoin the race.";
    }
    return "";
  }
  const wind = steadyWind;
  boat.wind = wind.speed;
  boat.from = wind.from;
  if (input.center) boat.steer = 0;
  else boat.steer = clamp(boat.steer + input.turn * 1.9 * dt, -1, 1);
  boat.weight = approach(boat.weight, input.lean || windwardSide(boat) * .42, 3.4, dt);
  boat.fore = approach(boat.fore, input.fore ?? 0, 3.0, dt);
  moveSheet(boat, input.sheet ?? 0, dt);
  boat.board = approach(boat.board, Number(boat.boardRaised), 4.8, dt);
  const apparent = difference(boat.from, boat.heading);
  const offWind = Math.abs(apparent);
  const sail = sailForWind(boat, offWind, wind, dt);
  const leeward = apparent < 0 ? 1 : -1;
  boat.boom = approach(boat.boom, leeward * boomAngle(boat.sheet), boat.sheetLoad < .15 ? 2.4 : 4.8, dt);
  const windHeel = leeward * sail.pressure * 15;
  const heelTarget = windHeel + boat.weight * 33;
  boat.heel = approach(boat.heel, heelTarget, 2.4, dt);
  boat.drive = sail.drive * (1 - 0.55 * clamp((Math.abs(boat.heel) - 13) / 40, 0, 1));
  const lessDrag = .25 * boat.board * clamp((offWind - 110) / 50, 0, 1);
  const bestFore = mix(.36,-.23,clamp((boat.speed-1.7)/1.25,0,1));
  const trimDrag = 1 - .16 * Math.max(0,Math.abs(boat.fore-bestFore)-.25);
  const targetSpeed = .16 + boat.drive * (2.35 + lessDrag) * trimDrag * (boat.entry?.pace ?? 1);
  boat.speed = approach(boat.speed, targetSpeed, boat.drive > 0.15 ? 1.18 : 0.72, dt);
  // A nearly stopped boat still turns slowly, so an inexperienced player can recover from a stall.
  const rudderRate = 12 + 27 * clamp(boat.speed / 2.6, 0, 1);
  boat.heading = wrap(boat.heading + (boat.steer * rudderRate - boat.heel * 0.12) * dt);
  boat.tack = tackForWind(boat.from, boat.heading, boat.tack);
  const direction = unit(boat.heading);
  const lateralPressure = Math.abs(Math.sin(radians(apparent))) * sail.pressure;
  boat.leeway = approach(boat.leeway, leeward * boat.board * lateralPressure * wind.speed / 13.2 * .92, 2.3, dt);
  const velocity = { x: direction.x * boat.speed + direction.z * boat.leeway,
    z: direction.z * boat.speed - direction.x * boat.leeway };
  const before = coursePosition(boat);
  boat.x += velocity.x * dt;
  boat.z += velocity.z * dt;
  boat.wakeClock += dt;
  if (boat.wakeClock >= 0.11 && boat.speed > 0.4) {
    boat.wakeClock = 0;
    const track = unit(degrees(Math.atan2(velocity.x, velocity.z)));
    boat.wake.push({ x: boat.x - direction.x * 1.2, z: boat.z - direction.z * 1.2, direction: track, time: boat.time, power: boat.speed });
  }
  while (boat.wake.length && boat.time - boat.wake[0].time > 4) boat.wake.shift();
  const progress = checkRaceProgress(boat,before,dt);
  if (progress) return progress;
  boat.spill = Math.abs(boat.heel) > 48 ? boat.spill + dt : Math.max(0, boat.spill - dt * 2);
  if (boat.spill > 0.68) {
    boat.recover = 1.85;
    return "Tom Tom capsized. Righting the dinghy…";
  }
  if (distance(boat.x, boat.z, raceTarget(boat)) > 100) {
    resetToCourse(boat);
    return "Back on the course.";
  }
  return "";
}

function rivalInput(boat) {
  const target = raceTarget(boat);
  const error = difference(bearingTo(boat.x,boat.z,target),boat.heading);
  const desiredRudder = clamp(error * .082,-.92,.92);
  const trim = sheetForWind(Math.abs(difference(boat.from,boat.heading))) - boat.sheet;
  return { turn: clamp((desiredRudder-boat.steer)*8,-1,1),
    lean: boat.heel > 19 ? -1 : boat.heel < -19 ? 1 : 0,
    fore: clamp((2.12-boat.speed) * .45,-.30,.38),
    sheet: Math.abs(trim) > .024 ? Math.sign(trim) : 0 };
}
