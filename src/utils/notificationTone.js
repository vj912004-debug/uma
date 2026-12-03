/** Soft Web Audio chimes for in-app notifications and alarms. */

let audioCtx = null;
let unlocked = false;

const getCtx = () => {
  const AC = window.AudioContext || window.webkitAudioContext;
  if (!AC) return null;
  if (!audioCtx) audioCtx = new AC();
  if (audioCtx.state === 'suspended') {
    audioCtx.resume().catch(() => {});
  }
  return audioCtx;
};

/** Call once after a user gesture so later tones are allowed. */
export const unlockNotificationAudio = () => {
  if (unlocked) return;
  const ctx = getCtx();
  if (!ctx) return;
  unlocked = true;
};

const tone = (ctx, { frequency, start, duration, peak = 0.22, type = 'sine' }) => {
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.type = type;
  osc.frequency.value = frequency;
  osc.connect(gain);
  gain.connect(ctx.destination);
  const t0 = ctx.currentTime + start;
  gain.gain.setValueAtTime(0.0001, t0);
  gain.gain.exponentialRampToValueAtTime(peak, t0 + 0.04);
  gain.gain.exponentialRampToValueAtTime(0.0001, t0 + duration);
  osc.start(t0);
  osc.stop(t0 + duration + 0.02);
};

/**
 * Play a short UI sound.
 * @param {'notify' | 'alarm' | 'success'} kind
 */
export const playNotificationTone = (kind = 'notify') => {
  try {
    const ctx = getCtx();
    if (!ctx) return;
    if (kind === 'alarm') {
      tone(ctx, { frequency: 880, start: 0, duration: 0.22, peak: 0.28 });
      tone(ctx, { frequency: 1175, start: 0.24, duration: 0.22, peak: 0.28 });
      tone(ctx, { frequency: 880, start: 0.48, duration: 0.28, peak: 0.26 });
      return;
    }
    if (kind === 'success') {
      tone(ctx, { frequency: 523.25, start: 0, duration: 0.14, peak: 0.18 });
      tone(ctx, { frequency: 659.25, start: 0.12, duration: 0.18, peak: 0.2 });
      return;
    }
    // Default notify: soft two-note chime
    tone(ctx, { frequency: 784, start: 0, duration: 0.16, peak: 0.2 });
    tone(ctx, { frequency: 1046.5, start: 0.14, duration: 0.22, peak: 0.22 });
  } catch {
    // Autoplay or AudioContext blocked — ignore
  }
};
