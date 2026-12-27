// The vault's ambience, made on the fly with Web Audio (no sound files): the fire's low roar
// and crackle, the grandfather clock's tick-tock, and rain (with the odd roll of thunder in a
// storm) when it's raining outside. Off unless the person turns it on.

export type AmbienceWeather = "clear" | "clouds" | "fog" | "rain" | "snow" | "storm" | null;

type AudioCtor = typeof AudioContext;

export function startAmbience(weather: AmbienceWeather): () => void {
  const Ctor: AudioCtor | undefined = typeof window !== "undefined"
    ? (window.AudioContext ?? (window as unknown as { webkitAudioContext?: AudioCtor }).webkitAudioContext)
    : undefined;
  if (!Ctor) return () => {};
  const ctx = new Ctor();
  void ctx.resume();
  const master = ctx.createGain();
  master.gain.setValueAtTime(0, ctx.currentTime);
  master.gain.linearRampToValueAtTime(0.55, ctx.currentTime + 1.5);
  master.connect(ctx.destination);

  // 2 seconds of white noise, reused by every sound
  const noise = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate);
  const data = noise.getChannelData(0);
  for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;

  const loop = (filters: BiquadFilterNode[], gain: number) => {
    const src = ctx.createBufferSource();
    src.buffer = noise; src.loop = true;
    const g = ctx.createGain(); g.gain.value = gain;
    let node: AudioNode = src;
    for (const f of filters) { node.connect(f); node = f; }
    node.connect(g); g.connect(master);
    src.start();
    return { src, g };
  };
  const filter = (type: BiquadFilterType, freq: number, q = 0.7) => {
    const f = ctx.createBiquadFilter(); f.type = type; f.frequency.value = freq; f.Q.value = q; return f;
  };
  // A short burst of filtered noise: a crackle, a tick, a raindrop.
  const burst = (type: BiquadFilterType, freq: number, peak: number, len: number, q = 1) => {
    const t = ctx.currentTime;
    const src = ctx.createBufferSource(); src.buffer = noise;
    const f = filter(type, freq, q);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(peak, t + 0.004);
    g.gain.exponentialRampToValueAtTime(0.0001, t + len);
    src.connect(f); f.connect(g); g.connect(master);
    src.start(t, Math.random() * 1.5, len + 0.05);
  };

  const timers: number[] = [];
  const every = (fn: () => void, min: number, max: number) => {
    let id = 0;
    const tick = () => { fn(); id = window.setTimeout(tick, min + Math.random() * (max - min)); timers.push(id); };
    id = window.setTimeout(tick, min); timers.push(id);
  };

  // fire: a soft roar, a flickering hiss, crackles and the occasional pop
  const roar = loop([filter("lowpass", 260)], 0.16);
  loop([filter("bandpass", 900, 0.6)], 0.025);
  every(() => {
    // the roar breathes
    roar.g.gain.setTargetAtTime(0.1 + Math.random() * 0.1, ctx.currentTime, 0.4);
  }, 400, 900);
  every(() => burst("highpass", 1800 + Math.random() * 2500, 0.08 + Math.random() * 0.18, 0.02 + Math.random() * 0.03), 70, 380);
  every(() => burst("bandpass", 600 + Math.random() * 500, 0.35, 0.09, 2), 2500, 7000);

  // the clock: tick (higher) and tock (lower), once a second
  let tock = false;
  every(() => { burst("bandpass", tock ? 1700 : 2600, 0.09, 0.035, 8); tock = !tock; }, 1000, 1000);

  // weather outside
  if (weather === "rain" || weather === "storm") {
    loop([filter("highpass", 500), filter("lowpass", 5000)], weather === "storm" ? 0.07 : 0.05);
    every(() => burst("bandpass", 3000 + Math.random() * 3000, 0.04, 0.015, 3), 30, 120);
  }
  if (weather === "storm") {
    every(() => {
      const t = ctx.currentTime;
      const src = ctx.createBufferSource(); src.buffer = noise; src.loop = true;
      const f = filter("lowpass", 110);
      const g = ctx.createGain();
      g.gain.setValueAtTime(0, t);
      g.gain.linearRampToValueAtTime(0.5, t + 0.3);
      g.gain.exponentialRampToValueAtTime(0.0001, t + 4.5);
      src.connect(f); f.connect(g); g.connect(master);
      src.start(t); src.stop(t + 4.6);
    }, 9000, 22000);
  }

  return () => {
    for (const id of timers) window.clearTimeout(id);
    const t = ctx.currentTime;
    master.gain.cancelScheduledValues(t);
    master.gain.setValueAtTime(master.gain.value, t);
    master.gain.linearRampToValueAtTime(0, t + 0.4);
    window.setTimeout(() => { void ctx.close(); }, 500);
  };
}
