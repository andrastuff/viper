// ============================================================
// Sound Utility — Web Audio API Notification Sounds
// ============================================================
// Generates subtle notification sounds without external files
// ============================================================

let audioCtx: AudioContext | null = null;

function getCtx(): AudioContext | null {
  try {
    if (!audioCtx) {
      audioCtx = new (window.AudioContext || (window as any).webkitAudioContext)();
    }
    return audioCtx;
  } catch {
    return null;
  }
}

/**
 * Play a subtle "new message" notification sound.
 * Like a soft chime — not intrusive.
 */
export function playMessageNotification() {
  const ctx = getCtx();
  if (!ctx) return;

  const osc = ctx.createOscillator();
  const gain = ctx.createGain();

  osc.connect(gain);
  gain.connect(ctx.destination);

  // Soft chime: two quick ascending tones
  osc.type = 'sine';
  gain.gain.setValueAtTime(0.08, ctx.currentTime);
  gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.3);

  // First tone
  osc.frequency.setValueAtTime(880, ctx.currentTime);
  // Second tone (slightly higher)
  osc.frequency.setValueAtTime(1100, ctx.currentTime + 0.15);

  osc.start(ctx.currentTime);
  osc.stop(ctx.currentTime + 0.3);
}

/**
 * Play a "god mode" beep — indicates entering a special mode.
 * Short, distinctive, single tone.
 */
export function playGodModeBeep() {
  const ctx = getCtx();
  if (!ctx) return;

  const osc = ctx.createOscillator();
  const gain = ctx.createGain();

  osc.connect(gain);
  gain.connect(ctx.destination);

  osc.type = 'triangle';
  gain.gain.setValueAtTime(0.1, ctx.currentTime);
  gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.15);

  // Distinctive frequency
  osc.frequency.setValueAtTime(660, ctx.currentTime);

  osc.start(ctx.currentTime);
  osc.stop(ctx.currentTime + 0.15);
}

/**
 * Play an "exit mode" beep — lower tone, indicates mode closed.
 */
export function playExitModeBeep() {
  const ctx = getCtx();
  if (!ctx) return;

  const osc = ctx.createOscillator();
  const gain = ctx.createGain();

  osc.connect(gain);
  gain.connect(ctx.destination);

  osc.type = 'triangle';
  gain.gain.setValueAtTime(0.1, ctx.currentTime);
  gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.2);

  // Descending tone
  osc.frequency.setValueAtTime(440, ctx.currentTime);

  osc.start(ctx.currentTime);
  osc.stop(ctx.currentTime + 0.2);
}