import { AI_ASSISTANT_NAME } from "@growspark/shared";

/**
 * Voice input for the assistant's composer (D182). The browser's own speech
 * recognition (Chrome and Edge) turns speech into text; the CRM never
 * receives audio, only the text the person then chooses to send. Where the
 * browser has no recognition, the microphone button is not shown at all.
 */

export const VOICE_LANGUAGES = [
  { code: "en-IN", short: "EN", label: "English (India)" },
  { code: "hi-IN", short: "HI", label: "Hindi" },
  { code: "ta-IN", short: "TA", label: "Tamil" },
] as const;

export type VoiceLanguage = (typeof VOICE_LANGUAGES)[number]["code"];

export const DEFAULT_VOICE_LANGUAGE: VoiceLanguage = "en-IN";

/** localStorage key for the chosen speech language. */
export const VOICE_LANGUAGE_KEY = "growspark.airaVoiceLanguage";

/** The microphone's tooltip: what it does and who handles the audio. */
export const VOICE_PRIVACY_NOTE = `Speak your question. Your browser turns speech into text; ${AI_ASSISTANT_NAME} only gets the text you send.`;

/** The small part of the Web Speech API we use. */
export interface SpeechRecognitionLike {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  maxAlternatives: number;
  start(): void;
  stop(): void;
  abort(): void;
  onresult: ((event: SpeechResultEvent) => void) | null;
  onerror: ((event: { error: string }) => void) | null;
  onend: (() => void) | null;
}

export interface SpeechResultEvent {
  resultIndex: number;
  results: ArrayLike<{ isFinal: boolean; 0: { transcript: string } }>;
}

export type SpeechRecognitionConstructor = new () => SpeechRecognitionLike;

/** The browser's recognition constructor, or null where there is none (Firefox, Safari without it, the server). */
export function speechRecognitionConstructor(scope: unknown = typeof window === "undefined" ? undefined : window): SpeechRecognitionConstructor | null {
  if (!scope || typeof scope !== "object") return null;
  const candidate = (scope as { SpeechRecognition?: unknown; webkitSpeechRecognition?: unknown }).SpeechRecognition ??
    (scope as { webkitSpeechRecognition?: unknown }).webkitSpeechRecognition;
  return typeof candidate === "function" ? (candidate as SpeechRecognitionConstructor) : null;
}

export function isVoiceLanguage(value: unknown): value is VoiceLanguage {
  return VOICE_LANGUAGES.some((language) => language.code === value);
}

/** Storage can be missing or blocked (private window): fall back to English. */
export function readVoiceLanguage(): VoiceLanguage {
  try {
    const stored = window.localStorage.getItem(VOICE_LANGUAGE_KEY);
    return isVoiceLanguage(stored) ? stored : DEFAULT_VOICE_LANGUAGE;
  } catch {
    return DEFAULT_VOICE_LANGUAGE;
  }
}

export function saveVoiceLanguage(language: VoiceLanguage): void {
  try {
    window.localStorage.setItem(VOICE_LANGUAGE_KEY, language);
  } catch {
    // Remembering is a convenience only.
  }
}

/** A calm, specific line for each recognition error; null for a stop the person chose. */
export function voiceErrorMessage(error: string): string | null {
  switch (error) {
    case "not-allowed":
    case "service-not-allowed":
      return "Microphone access is blocked. Allow it in your browser's site settings, then try again.";
    case "no-speech":
      return "I didn't catch anything. Try again and speak after the ring appears.";
    case "audio-capture":
      return "No microphone was found. Check that one is connected.";
    case "network":
      return "Speech recognition needs an internet connection. Check it and try again.";
    case "language-not-supported":
      return "This browser can't recognise that language. Pick another one.";
    case "aborted":
      return null;
    default:
      return "Voice input stopped. Try again, or type your question.";
  }
}

/** The composer text while listening: what was there before, then the words heard so far. */
export function joinTranscript(before: string, heard: string): string {
  const words = heard.replace(/\s+/g, " ").trim();
  if (words === "") return before;
  const base = before.trimEnd();
  return base === "" ? words : `${base} ${words}`;
}

/** All results so far, final and interim, as one string. */
export function transcriptOf(event: SpeechResultEvent): string {
  let text = "";
  for (let index = 0; index < event.results.length; index += 1) text += event.results[index]![0].transcript;
  return text;
}
