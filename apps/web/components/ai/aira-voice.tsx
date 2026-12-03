"use client";

import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { Mic, Square } from "lucide-react";
import { cn } from "cn";
import { Tooltip } from "@/components/ui/tooltip";
import {
  VOICE_LANGUAGES,
  VOICE_PRIVACY_NOTE,
  joinTranscript,
  readVoiceLanguage,
  saveVoiceLanguage,
  speechRecognitionConstructor,
  transcriptOf,
  voiceErrorMessage,
  type SpeechRecognitionLike,
  type VoiceLanguage,
} from "@/lib/voice-input";

/**
 * Voice input for the composer (D182). The browser's speech recognition
 * writes what it hears into the question box as the person speaks; nothing
 * is sent until they press Send. A second click or Esc stops listening.
 */

const noSubscription = () => () => {};

/** Whether this browser offers speech recognition; false on the server render. */
export function useVoiceSupported(): boolean {
  return useSyncExternalStore(
    noSubscription,
    () => speechRecognitionConstructor() !== null,
    () => false,
  );
}

export interface VoiceInput {
  supported: boolean;
  listening: boolean;
  language: VoiceLanguage;
  setLanguage: (language: VoiceLanguage) => void;
  /** A friendly line after a problem (blocked microphone, nothing heard); null otherwise. */
  message: string | null;
  start: () => void;
  stop: () => void;
  toggle: () => void;
}

export function useVoiceInput({ draft, setDraft }: { draft: string; setDraft: (text: string) => void }): VoiceInput {
  const supported = useVoiceSupported();
  const [listening, setListening] = useState(false);
  const [language, setLanguageState] = useState<VoiceLanguage>(() => (typeof window === "undefined" ? "en-IN" : readVoiceLanguage()));
  const [message, setMessage] = useState<string | null>(null);
  const recognition = useRef<SpeechRecognitionLike | null>(null);
  const draftRef = useRef(draft);
  const setDraftRef = useRef(setDraft);
  useEffect(() => {
    draftRef.current = draft;
    setDraftRef.current = setDraft;
  });

  // Never keep the microphone open after the panel goes away.
  useEffect(
    () => () => {
      recognition.current?.abort();
      recognition.current = null;
    },
    [],
  );

  function setLanguage(next: VoiceLanguage) {
    setLanguageState(next);
    saveVoiceLanguage(next);
  }

  function start() {
    const Recognition = speechRecognitionConstructor();
    if (!Recognition || recognition.current) return;
    const base = draftRef.current;
    const session = new Recognition();
    session.lang = language;
    session.continuous = false;
    session.interimResults = true;
    session.maxAlternatives = 1;
    session.onresult = (event) => setDraftRef.current(joinTranscript(base, transcriptOf(event)));
    session.onerror = (event) => setMessage(voiceErrorMessage(event.error));
    session.onend = () => {
      if (recognition.current === session) recognition.current = null;
      setListening(false);
    };
    recognition.current = session;
    setMessage(null);
    try {
      session.start();
      setListening(true);
    } catch {
      recognition.current = null;
      setMessage(voiceErrorMessage("unknown"));
    }
  }

  function stop() {
    recognition.current?.stop();
  }

  return { supported, listening, language, setLanguage, message, start, stop, toggle: () => (listening ? stop() : start()) };
}

/** The microphone button and its language picker. Renders nothing where the browser cannot recognise speech. */
export function VoiceControls({ voice, disabled, reducedMotion }: { voice: VoiceInput; disabled: boolean; reducedMotion: boolean }) {
  if (!voice.supported) return null;
  const current = VOICE_LANGUAGES.find((language) => language.code === voice.language) ?? VOICE_LANGUAGES[0];
  return (
    <div className="flex shrink-0 items-center" data-testid="aira-voice">
      <label className="sr-only" htmlFor="aira-voice-language">
        Speech language
      </label>
      <select
        id="aira-voice-language"
        value={voice.language}
        onChange={(event) => voice.setLanguage(event.target.value as VoiceLanguage)}
        disabled={voice.listening}
        title={current.label}
        className="h-7 cursor-pointer appearance-none rounded-md bg-transparent px-1 text-[11px] font-medium text-ink-muted hover:bg-surface-hover hover:text-ink focus-visible:outline-2 focus-visible:outline-ring disabled:cursor-default"
      >
        {VOICE_LANGUAGES.map((language) => (
          <option key={language.code} value={language.code}>
            {language.short}
          </option>
        ))}
      </select>
      <Tooltip label={voice.listening ? "Stop listening (Esc)" : VOICE_PRIVACY_NOTE} side="top">
        <button
          type="button"
          onClick={voice.toggle}
          disabled={disabled && !voice.listening}
          aria-label={voice.listening ? "Stop listening" : `Speak your question (${current.label})`}
          aria-pressed={voice.listening}
          data-testid="aira-mic"
          className={cn(
            "relative grid size-9 place-items-center rounded-full text-ink-muted hover:bg-surface-hover hover:text-ink disabled:cursor-not-allowed disabled:opacity-50",
            voice.listening && "bg-primary-soft text-primary hover:bg-primary-soft hover:text-primary",
          )}
        >
          {voice.listening && (
            <span
              aria-hidden="true"
              data-testid="aira-mic-ring"
              className={cn("absolute inset-0 rounded-full border-2 border-primary/50", !reducedMotion && "gs-aira-listen")}
            />
          )}
          {voice.listening ? <Square className="size-3.5 fill-current" aria-hidden="true" /> : <Mic className="size-4" aria-hidden="true" />}
        </button>
      </Tooltip>
    </div>
  );
}
