export type Mode = 'original' | 'constant' | 'relative' | 'regrid';
export type Changes = {
  mode: Mode;
  target: string;
  transpose: number;
  velocity: number;
  protectDrums: boolean;
  muted: number[];
  solo: number | null;
};
export interface DrumSelection {
  trackIndex: number;
  channel: number | null;
}
export type ExportOptions = { id: string } & (
  | (Omit<Changes, 'target' | 'solo'> & { bpm: number })
  | ({ mode: 'split' } & DrumSelection)
);

export interface MidiInfo {
  xm?: { title: string; instruments: number; patterns: number; channels: number };
  format: number;
  ppq: number;
  totalEvents: number;
  totalNotes: number;
  endTick: number;
  seconds: number;
  initialBpm: number;
  minBpm: number;
  maxBpm: number;
  tempoCount: number;
  tempoChanges: number;
  implicitTempo: boolean;
  tracks: {
    index: number;
    name: string;
    notes: number;
    low?: number;
    high?: number;
    lowAll?: number;
    highAll?: number;
    notePitchCount: number;
    noteChannels: { channel: number; pitchCount: number }[];
    channels: number[];
    events: number;
    endTick: number;
  }[];
  tempoMap: { tick: number; bpm: number; seconds: number }[];
  timeSignature: { tick: number; numerator: number; denominator: number };
  notes: {
    tick: number;
    end: number;
    pitch: number;
    track: number;
    velocity: number;
    channel: number;
    startTime: number;
    endTime: number;
  }[];
  warnings: string[];
}
export interface MidiFile {
  id: string;
  name: string;
  path: string | null;
  size: number;
  info: MidiInfo;
}
export interface ExportResult {
  path: string;
  name: string;
  bpm: number;
  seconds: number;
  size: number;
  splitTracks?: number;
}
export type Result<T> = { ok: true; data: T } | { ok: false; error: string };
export interface MidiApi {
  open: (xmOnly?: boolean) => Promise<Result<MidiFile | null>>;
  loadPath: (path: string) => Promise<Result<MidiFile>>;
  unload: (id: string) => Promise<Result<void>>;
  pathForFile: (file: File) => string;
  demo: (xm?: boolean) => Promise<Result<MidiFile>>;
  export: (options: ExportOptions) => Promise<Result<ExportResult | null>>;
  reveal: () => Promise<Result<void>>;
  minimize: () => void;
  maximize: () => void;
  close: () => void;
}
declare global {
  interface Window {
    midi?: MidiApi;
  }
}
