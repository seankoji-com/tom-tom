import type { Cue, Mix } from "./mix";

interface Voice {
  level: AudioParam;
  hz: AudioParam;
  rate?: AudioParam;
}

/** Permanent voices share a noise buffer, read from different offsets. */
export class AudioEngine {
  readonly context = new AudioContext({ latencyHint: "interactive" });
  private readonly master = this.context.createGain();
  private readonly stern = this.context.createStereoPanner();
  /** The wind is panned to the side it blows from. */
  private readonly windSide = this.context.createStereoPanner();
  private readonly noise: AudioBuffer;
  private readonly voices: Record<keyof Mix["levels"], Voice>;
  private readonly rivals: { wash: Voice; luff: Voice; pan: AudioParam }[];
  /** Where the passing powerboat's engine is heard, left to right. */
  private readonly motorPan: AudioParam;
  private readonly targets = new WeakMap<AudioParam, number>();
  private readonly shots = new Set<AudioScheduledSourceNode>();

  constructor(low: boolean) {
    const ctx = this.context;
    this.master.gain.value = 0;
    this.master.connect(ctx.destination);
    this.stern.connect(this.master);
    this.windSide.connect(this.master);
    this.noise = ctx.createBuffer(1, ctx.sampleRate * 3, ctx.sampleRate);
    // Mix octave bands into white noise to give the low water and hull
    // resonances some body without a separate sample or bass oscillator.
    const data = this.noise.getChannelData(0);
    let slow = 0, fast = 0;
    for (let i = 0; i < data.length; i++) {
      const white = Math.random() * 2 - 1;
      slow = slow * 0.987 + white * 0.058;
      fast = fast * 0.89 + white * 0.19;
      data[i] = 0.55 * white + slow + fast;
    }
    const motorSide = ctx.createStereoPanner();
    motorSide.connect(this.master);
    this.motorPan = motorSide.pan;
    this.voices = {
      wind: this.voice(850, 0.48, 0.31, 0.12, this.windSide),
      wash: this.voice(2200, 0.56, 1.28, 0.25),
      lap: this.voice(440, 0.8, 0.43, 0.75),
      wake: this.voice(270, 2.8, 4.73, 0.72, this.stern),
      luff: this.voice(1300, 0.72, 8.5, 0.97),
      rope: this.voice(2000, 1.15, 24, 0.46),
      creak: this.voice(340, 7.2, 19, 0.90),
      hum: this.voice(115, 9, 31, 0.5, this.stern),
      gust: this.voice(520, 0.7, 2.3, 0.3, this.windSide),
      motor: this.motor(motorSide),
    };
    this.rivals = Array.from({ length: low ? 1 : 3 }, (_, i) => {
      const panner = ctx.createStereoPanner();
      panner.connect(this.master);
      return {
        wash: this.voice(1800, 0.7, 0, 0, panner),
        luff: this.voice(1250, 0.8, 7.9 + i, 0.92, panner), pan: panner.pan,
      };
    });
  }

  private noiseSource() {
    const source = this.context.createBufferSource();
    source.buffer = this.noise;
    source.loop = true;
    return source;
  }

  private voice(hz: number, q: number, rate: number, depth: number, out: AudioNode = this.master): Voice {
    const ctx = this.context;
    const source = this.noiseSource();
    const filter = ctx.createBiquadFilter();
    filter.type = "bandpass";
    filter.frequency.value = hz;
    filter.Q.value = q;
    const gain = ctx.createGain();
    gain.gain.value = 0;
    filter.connect(gain).connect(out);
    const voice: Voice = { level: gain.gain, hz: filter.frequency };
    if (depth > 0) {
      const envelope = ctx.createGain();
      envelope.gain.value = 1 - depth / 2;
      const lfo = ctx.createOscillator();
      const amount = ctx.createGain();
      lfo.frequency.value = rate;
      amount.gain.value = depth / 2;
      lfo.connect(amount).connect(envelope.gain);
      source.connect(envelope).connect(filter);
      lfo.start();
      voice.rate = lfo.frequency;
    } else source.connect(filter);
    source.start(0, Math.random() * this.noise.duration);
    return voice;
  }

  /**
   * A powerboat engine: a buzzing note with a rumble an octave below, muffled as if heard across the water and
   * pulsing at the engine's beat. One pitch control moves both notes, so each kind of boat has its own.
   */
  private motor(out: AudioNode): Voice {
    const ctx = this.context;
    const pitch = ctx.createConstantSource();
    pitch.offset.value = 104;
    const muffle = ctx.createBiquadFilter();
    muffle.type = "lowpass";
    muffle.frequency.value = 620;
    muffle.Q.value = 0.8;
    const beat = ctx.createGain();
    beat.gain.value = 0.78;
    const gain = ctx.createGain();
    gain.gain.value = 0;
    for (const [type, octave, share] of [["sawtooth", 1, 0.5], ["square", 0.5, 0.34]] as const) {
      const osc = ctx.createOscillator();
      osc.type = type;
      // The oscillator's own frequency is zero; the shared pitch drives it.
      osc.frequency.value = 0;
      const tune = ctx.createGain();
      tune.gain.value = octave;
      pitch.connect(tune).connect(osc.frequency);
      const part = ctx.createGain();
      part.gain.value = share;
      osc.connect(part).connect(muffle);
      osc.start();
    }
    const lfo = ctx.createOscillator();
    const depth = ctx.createGain();
    lfo.frequency.value = 11.5;
    depth.gain.value = 0.22;
    lfo.connect(depth).connect(beat.gain);
    muffle.connect(beat).connect(gain).connect(out);
    pitch.start();
    lfo.start();
    return { level: gain.gain, hz: pitch.offset };
  }

  private target(param: AudioParam, value: number, now: number, tolerance = 0.001) {
    const last = this.targets.get(param);
    if (last !== undefined && Math.abs(last - value) < tolerance && (value !== 0 || last === 0)) return;
    this.targets.set(param, value);
    param.setTargetAtTime(value, now, 0.036);
  }

  setVolume(volume: number) { this.target(this.master.gain, volume, this.context.currentTime); }

  /** Attach a recorder only when a listening capture is requested. */
  capture() {
    const tap = this.context.createMediaStreamDestination();
    this.master.connect(tap);
    return { stream: tap.stream, release: () => {
      this.master.disconnect(tap);
      tap.stream.getTracks().forEach(track => track.stop());
    } };
  }

  update(mix: Mix) {
    const now = this.context.currentTime;
    const v = this.voices;
    for (const key in v) {
      const layer = key as keyof typeof v;
      this.target(v[layer].level, mix.levels[layer], now);
    }
    this.target(v.wind.hz, mix.windHz, now, 3);
    this.target(v.wash.hz, mix.washHz, now, 4);
    this.target(v.wake.hz, mix.wakeHz, now, 1);
    this.target(this.stern.pan, mix.sternPan, now, 0.01);
    this.target(this.windSide.pan, mix.windPan, now, 0.01);
    this.target(v.luff.hz, mix.clothHz, now, 2);
    this.target(v.luff.rate!, mix.flutterHz, now, 0.04);
    this.target(v.creak.hz, mix.creakHz, now, 1);
    this.target(v.motor.hz, mix.motorHz, now, 1);
    this.target(this.motorPan, mix.motorPan, now, 0.01);
    // A few rival voices go to the nearest boats; the fleet can be larger than the voice count.
    const nearest = [...mix.rivals].sort((a, b) => a.distance - b.distance);
    this.rivals.forEach((voice, i) => {
      const r = nearest[i] ?? { pan: 0, wash: 0, luff: 0 };
      this.target(voice.pan, r.pan, now, 0.01);
      this.target(voice.wash.level, r.wash, now);
      this.target(voice.luff.level, r.luff, now);
    });
    const startHorn = mix.cues.find((cue) => cue.name === "start-horn");
    for (const cue of mix.cues) {
      const afterStart = cue.name === "recall-horn" && startHorn?.tick === cue.tick;
      this.play(cue, now + (afterStart ? 1.15 : 0));
    }
  }

  stopShots() {
    for (const source of this.shots) source.stop();
  }

  // A resonant noise burst models the attack. Sweeping its resonant frequency
  // downwards gives a hollow hull knock or a splash falling back into the river.
  private play(cue: Cue, now: number) {
    const burst = (from: number, to: number, q: number, duration: number, level: number, attack = 0.004) => {
      const source = this.noiseSource();
      const filter = this.context.createBiquadFilter();
      filter.type = "bandpass";
      filter.Q.value = q;
      filter.frequency.setValueAtTime(from, now);
      filter.frequency.exponentialRampToValueAtTime(to, now + duration);
      source.connect(filter);
      this.envelope(source, filter, now, duration, attack, level * cue.strength);
    };
    const tone = (type: OscillatorType, from: number, to: number, duration: number, level: number, horn = false) => {
      const osc = this.context.createOscillator();
      osc.type = type;
      osc.frequency.setValueAtTime(from, now);
      osc.frequency.exponentialRampToValueAtTime(to, now + (horn ? 0.08 : duration));
      this.envelope(osc, osc, now, duration, horn ? 0.05 : 0.009, level * cue.strength, horn ? duration - 0.17 : 0);
    };
    // A struck bell: the note, its octave and a faint twelfth, each dying away faster than the one below.
    const bell = (hz: number, after: number, duration: number, level: number, type: OscillatorType = "sine") => {
      for (const [partial, share, length] of [[1, 1, 1], [2, 0.3, 0.6], [3.01, 0.1, 0.35]]) {
        const osc = this.context.createOscillator();
        osc.type = type;
        osc.frequency.value = hz * partial;
        this.envelope(osc, osc, now + after, duration * length, 0.006, level * share * cue.strength);
      }
    };
    switch (cue.name) {
      case "countdown-pip": tone("sine", 630, 640, 0.17, 0.18); break;
      // A rising fifth for a mark rounded; a quick sparkle up the chord for a star.
      case "mark-chime":
        bell(783.99, 0, 0.55, 0.12);
        bell(1174.66, 0.11, 0.8, 0.12);
        break;
      case "star-chime":
        bell(1318.51, 0, 0.3, 0.075);
        bell(1567.98, 0.07, 0.3, 0.075);
        bell(2093, 0.14, 0.7, 0.085);
        break;
      // After the finish horn has sounded: up the chord to the octave for a win, a shorter rise otherwise.
      case "fanfare-win":
        bell(523.25, 0.95, 0.22, 0.13, "triangle");
        bell(659.25, 1.09, 0.22, 0.13, "triangle");
        bell(783.99, 1.23, 0.22, 0.13, "triangle");
        bell(1046.5, 1.37, 1.3, 0.14, "triangle");
        bell(783.99, 1.37, 1.3, 0.07, "triangle");
        bell(659.25, 1.37, 1.3, 0.06, "triangle");
        break;
      case "fanfare":
        bell(392, 0.95, 0.22, 0.12, "triangle");
        bell(523.25, 1.09, 0.22, 0.12, "triangle");
        bell(659.25, 1.23, 0.95, 0.13, "triangle");
        break;
      case "gull": this.gull(now, cue.strength); break;
      case "rival-pip": tone("triangle", 510, 495, 0.25, 0.13); break;
      case "warning-horn":
      case "preparatory-horn":
      case "one-minute-horn":
      case "recall-horn":
      case "start-horn":
      case "finish-horn": {
        const finish = cue.name === "finish-horn";
        const pitch = finish ? 316 : cue.name === "recall-horn" ? 288 : 254;
        const length = finish ? 0.83 : cue.name === "one-minute-horn" ? 1.5 : cue.name === "start-horn" ? 1.1 : 0.53;
        tone("triangle", pitch * 0.94, pitch, length, 0.24, true);
        tone("sine", pitch * 1.46, pitch * 1.50, length, 0.095, true);
        burst(1500, 900, 0.8, 0.16, 0.18);
        break;
      }
      case "hull-impact":
        burst(3300, 620, 0.9, 0.12, 1.12, 0.001);
        tone("triangle", 185, 82, 0.32, 0.35);
        tone("sine", 98, 54, 0.48, 0.25);
        burst(1500, 270, 0.65, 0.57, 0.85, 0.05);
        break;
      case "buoy-impact":
        burst(850, 170, 0.8, 0.29, 1.05);
        tone("sine", 265, 79, 0.41, 0.42);
        burst(2200, 280, 0.7, 0.48, 0.74, 0.035);
        break;
      case "hull-slap":
        burst(1150, 185, 0.85, 0.22, 0.7, 0.012);
        tone("sine", 148, 78, 0.10, 0.12);
        break;
      case "cloth-rustle": burst(2300, 850, 0.9, 0.15, 0.21, 0.028); break;
      // A full sail taking the wind: a soft thump of cloth with a little snap on top.
      case "sail-fill":
        burst(620, 170, 0.9, 0.2, 0.5, 0.012);
        burst(2600, 900, 1.2, 0.07, 0.28, 0.003);
        break;
      case "boom-crack":
        burst(2700, 430, 0.65, 0.16, 0.95);
        tone("triangle", 195, 110, 0.086, 0.14);
        break;
      case "block-click": burst(3800, 1400, 2, 0.038, 0.8, 0.001); break;
      case "board-clunk":
        burst(780, 210, 1.2, 0.13, 0.72);
        tone("triangle", 155, 88, 0.14, 0.23);
        break;
      case "tiller-creak": burst(340, 500, 6, 0.18, 0.48, 0.023); break;
      case "capsize-splash": burst(3100, 180, 0.55, 1.05, 1.42, 0.055); break;
      case "afloat-splash": burst(1600, 330, 0.75, 0.43, 0.8, 0.028); break;
      // A powerboat warning a Sabot in her path, each with a horn her size: two quick beeps from the speedboat's
      // little electric horn, a brassy chord from the cruiser's air horn, the ferry's one long, deep blast.
      case "speedboat-horn": {
        const out = this.bus(cue.pan, 0.62);
        this.blast(now, 0.2, [415, 523], "square", 2600 * (0.6 + 0.4 * cue.strength), 0.06 * cue.strength, 0.012, out);
        this.blast(now + 0.3, 0.26, [415, 523], "square", 2600 * (0.6 + 0.4 * cue.strength), 0.06 * cue.strength, 0.012, out);
        break;
      }
      case "cruiser-horn":
        this.blast(now, 1.05, [233, 294, 349], "sawtooth", 1700 * (0.6 + 0.4 * cue.strength), 0.17 * cue.strength, 0.04,
          this.bus(cue.pan, 1.1), 0.03);
        break;
      case "rivercat-horn":
        this.blast(now, 2.3, [92, 138], "sawtooth", 640 * (0.7 + 0.3 * cue.strength), 0.2 * cue.strength, 0.2,
          this.bus(cue.pan, 2.35), 0.05);
        break;
      case "rowers-shout": this.shout(now, cue.strength, this.bus(cue.pan, 0.62)); break;
      // Run down by a powerboat: a splintering crunch, a deep thump, the mast going and a big splash.
      case "wreck-crash": {
        const s = cue.strength;
        burst(4200, 700, 0.7, 0.35, 1.5 * s, 0.001);
        tone("triangle", 140, 48, 0.6, 0.45 * s);
        tone("sine", 80, 36, 0.9, 0.4 * s);
        burst(2600, 520, 1.4, 0.5, 1.1 * s, 0.18);
        tone("triangle", 230, 95, 0.35, 0.2 * s);
        burst(3100, 180, 0.55, 1.6, 1.3 * s, 0.45);
        break;
      }
    }
  }

  /** A stereo bus placed at `pan` for one sound lasting `seconds`, taken down once it has played. */
  private bus(pan: number | undefined, seconds: number) {
    const ctx = this.context;
    const side = ctx.createStereoPanner();
    side.pan.value = pan ?? 0;
    side.connect(this.master);
    const timer = ctx.createConstantSource();
    timer.onended = () => { side.disconnect(); this.shots.delete(timer); };
    this.shots.add(timer);
    timer.start();
    timer.stop(ctx.currentTime + seconds + 0.1);
    return side;
  }

  /**
   * One horn blast: the horn's notes in a reedy wave through a resonant low-pass, swelling in over `attack` and
   * held to the end. A big horn takes a moment to come up to pitch, by `sag` of it.
   */
  private blast(at: number, length: number, notes: readonly number[], type: OscillatorType, bright: number, level: number,
    attack: number, out: AudioNode, sag = 0) {
    const ctx = this.context;
    const tone = ctx.createBiquadFilter();
    tone.type = "lowpass";
    tone.frequency.value = bright;
    tone.Q.value = 1.4;
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0, at);
    gain.gain.linearRampToValueAtTime(level, at + attack);
    gain.gain.setValueAtTime(level, at + length - 0.1);
    gain.gain.exponentialRampToValueAtTime(0.0001, at + length);
    tone.connect(gain).connect(out);
    notes.forEach((hz, i) => {
      const osc = ctx.createOscillator();
      osc.type = type;
      osc.frequency.setValueAtTime(hz * (1 - sag), at);
      osc.frequency.exponentialRampToValueAtTime(hz, at + attack + 0.1);
      const share = ctx.createGain();
      share.gain.value = 1 / notes.length;
      osc.connect(share).connect(tone);
      this.shots.add(osc);
      osc.onended = () => {
        this.shots.delete(osc);
        osc.disconnect();
        share.disconnect();
        if (i === 0) { tone.disconnect(); gain.disconnect(); }
      };
      osc.start(at);
      osc.stop(at + length);
    });
  }

  /**
   * "Hey!" from a rowing crew, two of them at once: a breathy h, then a shouted voice whose formants glide from
   * "eh" to "ee", the pitch jumping up and falling away.
   */
  private shout(now: number, strength: number, out: AudioNode) {
    const ctx = this.context;
    for (const [delay, pitch, loud] of [[0, 196, 1], [0.07, 247, 0.8]]) {
      const at = now + delay;
      const level = strength * loud;
      // The h: breath through an open mouth.
      const breath = this.noiseSource();
      const mouth = ctx.createBiquadFilter();
      mouth.type = "bandpass";
      mouth.frequency.value = 1800;
      mouth.Q.value = 0.6;
      breath.connect(mouth);
      this.envelope(breath, mouth, at, 0.09, 0.02, 0.09 * level, 0, out);
      // The vowel.
      const voice = ctx.createOscillator();
      voice.type = "sawtooth";
      const start = at + 0.05;
      voice.frequency.setValueAtTime(pitch * 0.9, start);
      voice.frequency.linearRampToValueAtTime(pitch * 1.12, start + 0.08);
      voice.frequency.exponentialRampToValueAtTime(pitch * 0.82, start + 0.4);
      const sum = ctx.createGain();
      sum.gain.setValueAtTime(0, start);
      sum.gain.linearRampToValueAtTime(level, start + 0.04);
      sum.gain.setValueAtTime(level, start + 0.26);
      sum.gain.exponentialRampToValueAtTime(0.0001, start + 0.42);
      sum.connect(out);
      const parts: AudioNode[] = [sum];
      for (const [from, to, q, share] of [[660, 420, 6, 1], [1750, 2250, 9, 0.6], [2600, 2950, 12, 0.35]]) {
        const formant = ctx.createBiquadFilter();
        formant.type = "bandpass";
        formant.Q.value = q;
        formant.frequency.setValueAtTime(from, start + 0.07);
        formant.frequency.linearRampToValueAtTime(to, start + 0.34);
        const gain = ctx.createGain();
        gain.gain.value = share;
        voice.connect(formant).connect(gain).connect(sum);
        parts.push(formant, gain);
      }
      this.shots.add(voice);
      voice.onended = () => {
        this.shots.delete(voice);
        voice.disconnect();
        for (const part of parts) part.disconnect();
      };
      voice.start(start);
      voice.stop(start + 0.43);
    }
  }

  /**
   * A silver gull somewhere off to one side: two to four cries, each a quick slide up and a longer fall, quiet
   * and thinned so it sits behind the boat's own sounds.
   */
  private gull(now: number, strength: number) {
    const ctx = this.context;
    const side = ctx.createStereoPanner();
    side.pan.value = Math.random() * 1.6 - 0.8;
    side.connect(this.master);
    const thin = ctx.createBiquadFilter();
    thin.type = "bandpass";
    thin.frequency.value = 1750;
    thin.Q.value = 1.1;
    thin.connect(side);
    const cries = 2 + Math.floor(Math.random() * 3);
    let at = now;
    for (let i = 0; i < cries; i++) {
      const osc = ctx.createOscillator();
      osc.type = "triangle";
      const low = 1050 + Math.random() * 160, high = 1820 + Math.random() * 260;
      osc.frequency.setValueAtTime(low, at);
      osc.frequency.linearRampToValueAtTime(high, at + 0.07);
      osc.frequency.exponentialRampToValueAtTime(low * 1.06, at + 0.27);
      // Later cries fade, as a call does.
      this.envelope(osc, osc, at, 0.29, 0.035, 0.05 * strength * (1 - i * 0.14), 0, thin);
      if (i === cries - 1) osc.addEventListener("ended", () => { thin.disconnect(); side.disconnect(); });
      at += 0.31 + Math.random() * 0.09;
    }
  }

  private envelope(source: AudioScheduledSourceNode, tail: AudioNode, now: number,
    duration: number, attack: number, level: number, hold = 0, out: AudioNode = this.master) {
    const gain = this.context.createGain();
    gain.gain.setValueAtTime(0, now);
    gain.gain.linearRampToValueAtTime(level, now + attack);
    if (hold) gain.gain.setValueAtTime(level, now + hold);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + duration);
    tail.connect(gain).connect(out);
    this.shots.add(source);
    source.onended = () => {
      this.shots.delete(source);
      source.disconnect();
      if (tail !== source) tail.disconnect();
      gain.disconnect();
    };
    if (source instanceof AudioBufferSourceNode) source.start(now, Math.random() * this.noise.duration);
    else source.start(now);
    source.stop(now + duration);
  }
}
