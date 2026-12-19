/**
 * Voice interface support (#867).
 *
 * - **Speech recognition**: {@link VoiceController.listen} wraps the Web Speech
 *   API (`SpeechRecognition` / `webkitSpeechRecognition`).
 * - **Voice commands**: phrases are registered with {@link VoiceController.command}
 *   and matched against what was heard; `{name}` placeholders capture words.
 * - **Text-to-speech**: {@link VoiceController.speak} wraps `speechSynthesis`.
 *
 * Browser APIs are accessed through a {@link VoiceEnvironment} that defaults to
 * the globals, so everything can be driven with fakes in tests. Nothing is
 * recorded or sent anywhere by the SDK itself; note that many browsers stream
 * recognition audio to a vendor service.
 */

export interface RecognitionResultLike {
  readonly transcript: string;
  readonly confidence: number;
}

export interface RecognitionLike {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  onresult: ((event: { results: ArrayLike<ArrayLike<RecognitionResultLike> & { isFinal?: boolean }> }) => void) | null;
  onerror: ((event: { error: string }) => void) | null;
  onend: (() => void) | null;
  start(): void;
  stop(): void;
}

export interface SynthesisLike {
  speak(utterance: unknown): void;
  cancel(): void;
}

export interface VoiceEnvironment {
  createRecognition?: () => RecognitionLike;
  synthesis?: SynthesisLike;
  createUtterance?: (text: string) => { lang: string; rate: number; pitch: number; onend: (() => void) | null; onerror: ((e: unknown) => void) | null };
}

function browserEnvironment(): VoiceEnvironment {
  const g = globalThis as unknown as Record<string, unknown>;
  const Recognition = (g['SpeechRecognition'] ?? g['webkitSpeechRecognition']) as (new () => RecognitionLike) | undefined;
  const Utterance = g['SpeechSynthesisUtterance'] as (new (text: string) => ReturnType<NonNullable<VoiceEnvironment['createUtterance']>>) | undefined;
  const env: VoiceEnvironment = {};
  if (Recognition) env.createRecognition = () => new Recognition();
  if (g['speechSynthesis']) env.synthesis = g['speechSynthesis'] as SynthesisLike;
  if (Utterance) env.createUtterance = (text) => new Utterance(text);
  return env;
}

export interface VoiceCommandMatch {
  phrase: string;
  params: Record<string, string>;
}

type CommandHandler = (match: VoiceCommandMatch) => void;

const normalize = (text: string): string => text.toLowerCase().replace(/[^\p{L}\p{N}\s{}]/gu, '').replace(/\s+/g, ' ').trim();

function compile(phrase: string): { regex: RegExp; names: string[] } {
  const names: string[] = [];
  const source = normalize(phrase)
    .split(' ')
    .map((word) => {
      const m = /^\{(\w+)\}$/.exec(word);
      if (m) {
        names.push(m[1] as string);
        return '(.+?)';
      }
      return word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    })
    .join(' ');
  return { regex: new RegExp(`^${source}$`), names };
}

export class VoiceController {
  private readonly commands: Array<{ phrase: string; regex: RegExp; names: string[]; handler: CommandHandler }> = [];
  private recognition: RecognitionLike | undefined;
  private readonly env: VoiceEnvironment;

  constructor(env?: VoiceEnvironment) {
    this.env = env ?? browserEnvironment();
  }

  get recognitionSupported(): boolean {
    return this.env.createRecognition !== undefined;
  }

  get speechSupported(): boolean {
    return this.env.synthesis !== undefined && this.env.createUtterance !== undefined;
  }

  /** Registers a command phrase, e.g. `'check in will {id}'`. */
  command(phrase: string, handler: CommandHandler): this {
    this.commands.push({ phrase, ...compile(phrase), handler });
    return this;
  }

  /** Runs the first registered command matching `heard`. Returns `true` if one ran. */
  handle(heard: string): boolean {
    const text = normalize(heard);
    for (const cmd of this.commands) {
      const m = cmd.regex.exec(text);
      if (!m) continue;
      const params: Record<string, string> = {};
      cmd.names.forEach((name, i) => {
        params[name] = m[i + 1] as string;
      });
      cmd.handler({ phrase: cmd.phrase, params });
      return true;
    }
    return false;
  }

  /**
   * Starts listening. Final transcripts are passed to registered commands and to
   * `onTranscript`. Returns a function that stops listening.
   */
  listen(options: { lang?: string; onTranscript?: (text: string, matched: boolean) => void; onError?: (error: string) => void } = {}): () => void {
    if (!this.env.createRecognition) throw new Error('Speech recognition is not supported in this environment');
    this.recognition?.stop();
    const rec = this.env.createRecognition();
    rec.lang = options.lang ?? 'en-US';
    rec.continuous = true;
    rec.interimResults = false;
    rec.onresult = (event) => {
      for (let i = 0; i < event.results.length; i++) {
        const alt = event.results[i]?.[0];
        if (!alt) continue;
        options.onTranscript?.(alt.transcript, this.handle(alt.transcript));
      }
    };
    rec.onerror = (event) => options.onError?.(event.error);
    this.recognition = rec;
    rec.start();
    return () => this.stopListening();
  }

  stopListening(): void {
    this.recognition?.stop();
    this.recognition = undefined;
  }

  /** Speaks `text`. Resolves when finished, rejects on a synthesis error. */
  speak(text: string, options: { lang?: string; rate?: number; pitch?: number } = {}): Promise<void> {
    const { synthesis, createUtterance } = this.env;
    if (!synthesis || !createUtterance) return Promise.reject(new Error('Text-to-speech is not supported in this environment'));
    return new Promise<void>((resolve, reject) => {
      const utterance = createUtterance(text);
      utterance.lang = options.lang ?? 'en-US';
      utterance.rate = options.rate ?? 1;
      utterance.pitch = options.pitch ?? 1;
      utterance.onend = () => resolve();
      utterance.onerror = (e) => reject(e instanceof Error ? e : new Error('Speech synthesis failed'));
      synthesis.speak(utterance);
    });
  }

  cancelSpeech(): void {
    this.env.synthesis?.cancel();
  }
}
