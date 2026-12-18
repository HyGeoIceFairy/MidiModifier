import { useEffect, useRef, useState } from 'react';
import type { Preview } from './music';

// Schedule a short look-ahead window on the audio clock. Bound polyphony
// independently of the number of notes visible in the score.
function voice(
  ctx: AudioContext,
  bus: GainNode,
  note: Preview['notes'][number],
  at: number,
  length: number,
) {
  const osc = ctx.createOscillator();
  const envelope = ctx.createGain();
  const frequency = 440 * 2 ** ((note.pitch - 69) / 12);
  osc.type = note.drums || note.pitch < 48 ? 'sine' : 'triangle';
  osc.frequency.setValueAtTime(frequency, at);
  if (note.drums) {
    length = Math.min(0.13, length);
    osc.frequency.exponentialRampToValueAtTime(frequency * 0.32, at + length);
  }
  const peak = (0.19 * note.velocity) / 127;
  envelope.gain.setValueAtTime(0, at);
  envelope.gain.linearRampToValueAtTime(peak, at + 0.006);
  envelope.gain.exponentialRampToValueAtTime(peak * (note.drums ? 0.01 : 0.5), at + length);
  envelope.gain.linearRampToValueAtTime(0, at + length + 0.045);
  osc.connect(envelope).connect(bus);
  osc.start(at);
  osc.stop(at + length + 0.05);
  return osc;
}

export type Region = [number, number];

export function usePlayer(score: Preview, blocked: boolean) {
  const audio = useRef<AudioContext | null>(null);
  const gain = useRef<GainNode | null>(null);
  const [playing, setPlaying] = useState(false);
  const [seekId, setSeekId] = useState(0);
  const [position, setPosition] = useState(0);
  const [volume, setVolume] = useState(60);
  const [loop, setLoop] = useState(false);
  const [region, setRegion] = useState<Region | null>(null);
  const lastVolume = useRef(60);
  const [left, right] = region ?? [0, 1];
  const [failure, setFailure] = useState('');
  const fraction = useRef(0);
  const disabled = blocked || score.sampled || !score.notes.length || !score.seconds;
  function seek(value: number) {
    if (region && (value < left || value >= right)) {
      setRegion(null);
      setLoop(false);
    }
    setPosition((fraction.current = Math.max(0, Math.min(1, value))));
    setSeekId((id) => id + 1);
  }
  function select(range: Region | null) {
    if (range) {
      fraction.current = range[0];
      setPosition(range[0]);
    }
    setRegion(range);
    setLoop(!!range);
  }
  function toggleLoop() {
    if (region) select(null);
    else setLoop(!loop);
  }
  function mute() {
    if (volume) lastVolume.current = volume;
    setVolume(volume ? 0 : lastVolume.current);
  }
  function stop() {
    setPlaying(false);
    seek(left);
  }
  function toggle() {
    if (playing) {
      setPlaying(false);
      return;
    }
    if (disabled) return;
    try {
      const ctx = (audio.current ??= new AudioContext());
      const failed = () => {
        setFailure('无法启动音频设备');
        setPlaying(false);
      };
      void ctx.resume().catch(failed);
      if (fraction.current >= 1) seek(0);
      setFailure('');
      setPlaying(true);
    } catch {
      setFailure('无法启动音频设备');
    }
  }
  useEffect(
    () => () => {
      void audio.current?.close();
    },
    [],
  );
  useEffect(() => {
    if (disabled) setPlaying(false);
    if (!playing || disabled || !audio.current) return;
    const ctx = audio.current,
      bus = ctx.createGain();
    bus.gain.value = volume / 100;
    gain.current = bus;
    const compressor = ctx.createDynamicsCompressor();
    bus.connect(compressor).connect(ctx.destination);
    const voices = new Set<OscillatorNode>();
    const { notes, seconds } = score;
    const begin = left * seconds,
      end = right * seconds;
    const duration = end - begin;
    const start = ctx.currentTime + 0.02 - fraction.current * seconds;
    let cycle = start;
    let cursor = 0;
    // Queue the next pass before reaching a loop boundary. Use the audio
    // clock for both the note times and the cursor, even after many passes.
    const canRepeat = loop && duration >= 0.05;
    const first = notes.findIndex((n) => n.end > begin);
    const step = () => {
      const time = ctx.currentTime - start;
      if (time >= end && !canRepeat) {
        stop();
        return;
      }
      if (canRepeat && cycle + end < ctx.currentTime) {
        cycle += Math.floor((ctx.currentTime - cycle - begin) / duration) * duration;
        cursor = first < 0 ? notes.length : first;
      }
      const until = ctx.currentTime + 0.12;
      do {
        while (
          cursor < notes.length &&
          notes[cursor].start < end &&
          cycle + notes[cursor].start <= until
        ) {
          const n = notes[cursor++];
          const at = Math.max(ctx.currentTime, cycle + begin, cycle + n.start);
          const length = cycle + Math.min(n.end, end) - at;
          if (length <= 0 || voices.size >= 80) continue;
          const osc = voice(ctx, bus, n, at, Math.max(0.008, length));
          voices.add(osc);
          osc.onended = () => voices.delete(osc);
        }
        if (!canRepeat || cycle + end > until) break;
        cycle += duration;
        cursor = first < 0 ? notes.length : first;
      } while (cycle + begin <= until);
      const local = time < end ? Math.max(begin, time) : begin + ((time - begin) % duration);
      setPosition((fraction.current = local / seconds));
    };
    step();
    const timer = window.setInterval(step, 30);
    return () => {
      window.clearInterval(timer);
      bus.disconnect();
      compressor.disconnect();
      gain.current = null;
      for (const osc of voices) osc.stop();
    };
  }, [score, playing, disabled, seekId, loop, region]);
  useEffect(() => {
    const node = gain.current;
    if (node) node.gain.setTargetAtTime(volume / 100, node.context.currentTime, 0.01);
  }, [volume, playing, score, seekId, loop]);
  return {
    toggle,
    playing,
    disabled,
    position,
    seek,
    stop,
    loop,
    toggleLoop,
    region,
    select,
    mute,
    volume,
    setVolume,
    failure,
  };
}
