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
    this.voices = {
      wind: this.voice(850, 0.48, 0.31, 0.12, this.windSide),
      wash: this.voice(2200, 0.56, 1.28, 0.25),
      lap: this.voice(440, 0.8, 0.43, 0.75),
      wake: this.voice(270, 2.8, 4.73, 0.72, this.stern),
      luff: this.voice(1300, 0.72, 8.5, 0.97),
      rope: this.voice(2000, 1.15, 24, 0.46),
      creak: this.voice(340, 7.2, 19, 0.90),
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
    switch (cue.name) {
      case "countdown-pip": tone("sine", 630, 640, 0.17, 0.18); break;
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
    }
  }

  private envelope(source: AudioScheduledSourceNode, tail: AudioNode, now: number,
    duration: number, attack: number, level: number, hold = 0) {
    const gain = this.context.createGain();
    gain.gain.setValueAtTime(0, now);
    gain.gain.linearRampToValueAtTime(level, now + attack);
    if (hold) gain.gain.setValueAtTime(level, now + hold);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + duration);
    tail.connect(gain).connect(this.master);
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
