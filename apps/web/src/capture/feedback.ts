/**
 * Small "you got it" signals during the guided scan: a vibration where the browser supports it,
 * a haptic tap on iPhone, and a short click sound.
 *
 * iPhone Safari has no Vibration API. Since iOS 18, toggling a native switch control gives a
 * light haptic tap, so on iPhone we click a hidden `<input type="checkbox" switch>`. Older iOS
 * versions simply skip it.
 *
 * Sound uses Web Audio. Browsers only allow it after a tap, so `primeFeedback()` must be called
 * from the scan's start button handler, before any `await`. On iPhone it follows the ring/silent
 * switch: a phone on silent stays silent.
 */

let audio: AudioContext | null = null;
let switchLabel: HTMLLabelElement | null = null;

function canVibrate(): boolean {
  return typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function';
}

function hapticSwitch(): HTMLLabelElement | null {
  if (typeof document === 'undefined') return null;
  if (switchLabel?.isConnected) return switchLabel;
  const label = document.createElement('label');
  label.setAttribute('aria-hidden', 'true');
  label.style.cssText = 'position:fixed;left:-9999px;top:0;width:1px;height:1px;overflow:hidden;opacity:0;pointer-events:none';
  const input = document.createElement('input');
  input.type = 'checkbox';
  input.setAttribute('switch', '');
  input.tabIndex = -1;
  label.appendChild(input);
  document.body.appendChild(label);
  switchLabel = label;
  return label;
}

/** Call from the start button handler, before any `await`, so sound is allowed. */
export function primeFeedback(): void {
  try {
    const Ctx = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (Ctx && !audio) audio = new Ctx();
    void audio?.resume();
  } catch {
    audio = null;
  }
  if (!canVibrate()) hapticSwitch();
}

function tone(freq: number, startIn: number, durationSec: number, volume: number): void {
  if (!audio || audio.state !== 'running') return;
  const t = audio.currentTime + startIn;
  const osc = audio.createOscillator();
  const gain = audio.createGain();
  osc.type = 'sine';
  osc.frequency.value = freq;
  gain.gain.setValueAtTime(0.0001, t);
  gain.gain.exponentialRampToValueAtTime(volume, t + 0.005);
  gain.gain.exponentialRampToValueAtTime(0.0001, t + durationSec);
  osc.connect(gain).connect(audio.destination);
  osc.start(t);
  osc.stop(t + durationSec + 0.02);
}

function haptic(pattern: number | number[]): void {
  if (canVibrate()) {
    navigator.vibrate(pattern);
    return;
  }
  const taps = Array.isArray(pattern) ? Math.ceil(pattern.length / 2) : 1;
  for (let i = 0; i < taps; i++) window.setTimeout(() => hapticSwitch()?.click(), i * 140);
}

/** A photo spot was captured. */
export function feedbackCapture(): void {
  haptic(30);
  tone(1500, 0, 0.05, 0.15);
}

/** The whole circle is done. */
export function feedbackComplete(): void {
  haptic([40, 60, 40]);
  tone(1200, 0, 0.09, 0.18);
  tone(1800, 0.11, 0.12, 0.18);
}

/** The scan has to start again. */
export function feedbackFail(): void {
  haptic([80, 60, 80]);
  tone(330, 0, 0.18, 0.2);
}
