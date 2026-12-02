import { normalizeTableKey } from "@/lib/format";

export interface AlertTableInfo {
  tableNumber: string;
  tableName?: string;
}

export interface KitchenAlertOptions {
  sound: boolean;
  voice: boolean;
  cancelPreviousSpeech?: boolean;
}

export interface KitchenAlertResult {
  soundPlayed: boolean;
  speechQueued: boolean;
  spokenText: string;
}

type BrowserWindow = Window & {
  webkitAudioContext?: typeof AudioContext;
};

let sharedAudioContext: AudioContext | null = null;
let cachedVoices: SpeechSynthesisVoice[] = [];
const speechTimers = new Set<number>();
let voicesListenerAttached = false;

function getAudioContext(): AudioContext | null {
  if (typeof window === "undefined") return null;
  if (sharedAudioContext && sharedAudioContext.state !== "closed") {
    return sharedAudioContext;
  }
  const AudioCtx = window.AudioContext ?? (window as BrowserWindow).webkitAudioContext;
  if (!AudioCtx) return null;
  sharedAudioContext = new AudioCtx();
  return sharedAudioContext;
}

export function isKitchenAudioUnlocked(): boolean {
  return sharedAudioContext?.state === "running";
}

export async function unlockKitchenAudio(): Promise<boolean> {
  const ctx = getAudioContext();
  if (!ctx) return false;
  try {
    if (ctx.state === "suspended") {
      await ctx.resume();
    }
    // Play a 1-sample silent buffer to satisfy iOS Safari audio unlock rules
    const buffer = ctx.createBuffer(1, 1, 22050);
    const source = ctx.createBufferSource();
    source.buffer = buffer;
    source.connect(ctx.destination);
    source.start(0);
    return ctx.state === "running";
  } catch {
    return false;
  }
}

function scheduleBellStrike(
  ctx: AudioContext,
  destination: AudioNode,
  startTime: number,
  fundamentalHz: number,
  durationSec: number,
  peakGain: number,
) {
  const partials: { ratio: number; gainRatio: number; decayRatio: number }[] = [
    { ratio: 1, gainRatio: 1, decayRatio: 1 },
    { ratio: 2, gainRatio: 0.42, decayRatio: 0.62 },
    { ratio: 3.01, gainRatio: 0.16, decayRatio: 0.36 },
  ];

  for (const partial of partials) {
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();

    osc.type = "sine";
    osc.frequency.setValueAtTime(fundamentalHz * partial.ratio, startTime);

    const partialPeak = peakGain * partial.gainRatio;
    const endTime = startTime + durationSec * partial.decayRatio;

    gain.gain.setValueAtTime(0.0001, startTime);
    gain.gain.linearRampToValueAtTime(partialPeak, startTime + 0.008);
    gain.gain.exponentialRampToValueAtTime(0.0001, endTime);

    osc.connect(gain);
    gain.connect(destination);

    osc.start(startTime);
    osc.stop(endTime + 0.02);
  }
}

export async function playTingTing(): Promise<boolean> {
  const ctx = getAudioContext();
  if (!ctx) return false;

  try {
    if (ctx.state === "suspended") {
      await ctx.resume();
    }
  } catch {
    return false;
  }

  if (ctx.state !== "running") return false;

  const master = ctx.createGain();
  master.gain.setValueAtTime(0.85, ctx.currentTime);
  master.connect(ctx.destination);

  const t0 = ctx.currentTime + 0.015;
  // Crisp double-bell "Ting! Ting!" (E6 -> A6)
  scheduleBellStrike(ctx, master, t0, 1318.51, 0.48, 0.34);
  scheduleBellStrike(ctx, master, t0 + 0.23, 1760.0, 0.72, 0.38);

  return true;
}

export function isSpeechSupported(): boolean {
  return (
    typeof window !== "undefined" &&
    "speechSynthesis" in window &&
    typeof window.SpeechSynthesisUtterance !== "undefined"
  );
}

export function warmUpSpeechVoices() {
  if (!isSpeechSupported()) return;
  const load = () => {
    const list = window.speechSynthesis.getVoices();
    if (list.length > 0) cachedVoices = list;
  };
  load();
  if (!voicesListenerAttached) {
    voicesListenerAttached = true;
    window.speechSynthesis.addEventListener?.("voiceschanged", load);
  }
}

function pickVietnameseVoice(): SpeechSynthesisVoice | null {
  if (!isSpeechSupported()) return null;
  const voices = window.speechSynthesis.getVoices();
  const list = voices.length > 0 ? voices : cachedVoices;
  if (list.length === 0) return null;

  const viVoices = list.filter((voice) => voice.lang.toLowerCase().replace("_", "-").startsWith("vi"));
  if (viVoices.length === 0) return null;

  const preferred = viVoices.find((voice) => /linh|hoaimy|google|natural|enhanced/i.test(voice.name));
  return preferred ?? viVoices.find((voice) => voice.localService) ?? viVoices[0];
}

export function formatTableSpokenLabel(tableNumber: string, tableName?: string): string {
  const rawNumber = tableNumber.trim();
  const rawName = tableName?.trim() ?? "";

  if (!rawNumber && !rawName) return "chưa rõ bàn";

  const base = rawNumber
    ? /^b[aà]n\b/i.test(rawNumber)
      ? rawNumber
      : `bàn ${rawNumber}`
    : rawName;

  if (!rawName || !rawNumber) return base;

  const numberKey = normalizeTableKey(rawNumber);
  const nameKey = normalizeTableKey(rawName);
  if (!nameKey || nameKey === numberKey) return base;

  return `${base}, ${rawName}`;
}

export function buildNewOrderSpeechText(entries: AlertTableInfo[]): string {
  const uniqueLabels: string[] = [];
  const seen = new Set<string>();

  for (const entry of entries) {
    const label = formatTableSpokenLabel(entry.tableNumber, entry.tableName);
    const key = label.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    uniqueLabels.push(label);
  }

  if (uniqueLabels.length === 0) return "Có đơn mới";
  if (uniqueLabels.length === 1) return `Có đơn mới, ${uniqueLabels[0]}`;
  return `Có ${entries.length} đơn mới, ${uniqueLabels.join(", ")}`;
}

export function stopKitchenSpeech() {
  if (typeof window !== "undefined") {
    for (const timer of speechTimers) {
      window.clearTimeout(timer);
    }
    speechTimers.clear();
  }
  if (isSpeechSupported()) {
    window.speechSynthesis.cancel();
  }
}

export async function announceKitchenOrders(
  entries: AlertTableInfo[],
  options: KitchenAlertOptions,
): Promise<KitchenAlertResult> {
  const spokenText = buildNewOrderSpeechText(entries);
  let soundPlayed = false;

  if (options.sound) {
    soundPlayed = await playTingTing();
  }

  let speechQueued = false;
  if (options.voice && isSpeechSupported()) {
    warmUpSpeechVoices();
    const speakNow = () => {
      try {
        if (options.cancelPreviousSpeech) {
          window.speechSynthesis.cancel();
        }
        window.speechSynthesis.resume();
        const utterance = new SpeechSynthesisUtterance(spokenText);
        utterance.lang = "vi-VN";
        utterance.rate = 0.96;
        utterance.pitch = 1;
        utterance.volume = 1;
        const voice = pickVietnameseVoice();
        if (voice) utterance.voice = voice;
        window.speechSynthesis.speak(utterance);
      } catch {
        // Ignore speech synthesis errors on unsupported environments
      }
    };

    if (soundPlayed && typeof window !== "undefined") {
      if (options.cancelPreviousSpeech) {
        for (const timer of speechTimers) {
          window.clearTimeout(timer);
        }
        speechTimers.clear();
      }
      const timerId = window.setTimeout(() => {
        speechTimers.delete(timerId);
        speakNow();
      }, 520);
      speechTimers.add(timerId);
    } else {
      speakNow();
    }
    speechQueued = true;
  }

  return { soundPlayed, speechQueued, spokenText };
}
