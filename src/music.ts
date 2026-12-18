import { useState } from 'react';
import type { Changes, MidiInfo } from './types';

export const formatBpm = (value: number) => Number(value.toFixed(2)).toString();
export function clock(seconds: number) {
  const tenths = Math.round(seconds * 10);
  return (
    String(Math.floor(tenths / 600)).padStart(2, '0') +
    ':' +
    ((tenths % 600) / 10).toFixed(1).padStart(4, '0')
  );
}
export const sizeOf = (bytes: number) =>
  bytes < 1024
    ? bytes + ' B'
    : bytes < 1048576
      ? (bytes / 1024).toFixed(1) + ' KB'
      : (bytes / 1048576).toFixed(1) + ' MB';
export const signed = (n: number) => (n > 0 ? '+' + n : String(n));
export const fill = (value: number, max = 100, min = 0) =>
  ({
    '--fill': Math.max(0, Math.min(100, ((value - min) * 100) / (max - min) || 0)) + '%',
  }) as React.CSSProperties;
export const colorOf = (index: number) =>
  ['#b6a1ff', '#59e2bc', '#ffbe72', '#79bdff', '#f38fb7', '#cce97d'][index % 6];

export function defaults(info: MidiInfo): Changes {
  return {
    mode: 'original',
    target: formatBpm(info.initialBpm),
    transpose: 0,
    velocity: 100,
    protectDrums: true,
    muted: [],
    solo: null,
  };
}

export function useEdits(info: MidiInfo) {
  const [history, set] = useState(() => ({ list: [defaults(info)], index: 0, group: '', time: 0 }));
  const changes = history.list[history.index];
  function update(patch: Partial<Changes>, group = '') {
    set((h) => {
      const now = performance.now();
      const merge = group && group === h.group && now - h.time < 650;
      const list = h.list.slice(0, h.index + (merge ? 0 : 1)).slice(-60);
      list.push({ ...h.list[h.index], ...patch });
      return { list, index: list.length - 1, group, time: now };
    });
  }
  function move(delta: number) {
    set((h) => ({
      ...h,
      group: '',
      index: Math.max(0, Math.min(h.index + delta, h.list.length - 1)),
    }));
  }
  return {
    changes,
    update,
    move,
    canUndo: history.index > 0,
    canRedo: history.index < history.list.length - 1,
  };
}

export function plan(info: MidiInfo, edits: Changes) {
  const { mode, target, transpose, protectDrums, solo } = edits;
  const bpm = mode === 'original' ? info.initialBpm : Number(target);
  const muted = new Set(
    solo === null
      ? edits.muted
      : info.tracks.filter((t) => t.notes && t.index !== solo).map((t) => t.index),
  );
  const active = info.tracks.filter((t) => t.notes && !muted.has(t.index));
  let error = '';
  if (mode !== 'original' && (!/^\d+(\.\d{1,2})?$/.test(target) || bpm < 4 || bpm > 999))
    error = '请输入 4–999 BPM，最多两位小数。';
  else if (
    mode === 'relative' &&
    Math.round(((60e6 / info.minBpm) * info.initialBpm) / bpm) > 0xffffff
  )
    error = '部分速度过低，请提高目标 BPM。';
  else if (info.totalNotes && !active.length) error = '请至少保留一条有音符的轨道。';
  else if (
    active.some(
      (t) =>
        (protectDrums ? (t.low ?? 127) : t.lowAll!) + transpose < 0 ||
        (protectDrums ? (t.high ?? 0) : t.highAll!) + transpose > 127,
    )
  )
    error = '移调超出 MIDI 音域，请减小幅度。';
  const initial = Math.round(60e6 / (error ? info.initialBpm : bpm));
  const ratio = mode === 'relative' ? (initial * info.initialBpm) / 60e6 : 1;
  const seconds =
    mode === 'constant'
      ? (info.endTick * initial) / (info.ppq * 1e6)
      : mode === 'regrid'
        ? (Math.round((info.seconds * info.ppq * 1e6) / initial) * initial) / (info.ppq * 1e6)
        : info.seconds * ratio;
  const speed = mode === 'constant' || mode === 'relative' ? bpm / info.initialBpm : 1;
  return {
    error,
    bpm,
    muted,
    seconds,
    speed,
    initial,
    ratio,
    activeNotes: active.reduce((sum, t) => sum + t.notes, 0),
  };
}

export function preview(info: MidiInfo, changes: Changes) {
  const { mode, transpose, protectDrums, velocity } = changes;
  const { muted, seconds, ratio, initial } = plan(info, changes);
  const unit = initial / (info.ppq * 1e6);
  const at = (tick: number, time: number) =>
    mode === 'constant'
      ? tick * unit
      : mode === 'regrid'
        ? Math.round(time / unit) * unit
        : time * ratio;
  const notes = info.notes
    .filter((n) => !muted.has(n.track))
    .map((n) => ({
      track: n.track,
      pitch: n.pitch + (protectDrums && n.channel === 10 ? 0 : transpose),
      velocity: Math.min(127, Math.max(1, Math.round((n.velocity * velocity) / 100))),
      start: at(n.tick, n.startTime),
      end: at(n.end, n.endTime),
      drums: n.channel === 10,
    }));
  return { notes, seconds, sampled: info.totalNotes > info.notes.length };
}
export type Preview = ReturnType<typeof preview>;
export type Edit = ReturnType<typeof useEdits>['update'];
