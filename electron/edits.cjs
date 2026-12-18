'use strict';
const { MidiError, MidiTrackWriter, parseMidi, convertMidi, MAX_FILE_SIZE } = require('./midi.cjs');

// The renderer receives a bounded, time-indexed preview. Sampling is only
// for drawing. Export always visits the original, complete event stream.
function analyze(bytes) {
  const document = parseMidi(bytes, undefined, 50000);
  const { info, tempoMap } = document;
  function seconds(tick) {
    let left = 0,
      right = tempoMap.length;
    while (left + 1 < right) {
      const mid = (left + right) >> 1;
      if (tempoMap[mid].tick <= tick) left = mid;
      else right = mid;
    }
    const point = tempoMap[left];
    return point.seconds + ((tick - point.tick) * point.micros) / (info.ppq * 1e6);
  }
  for (const note of info.notes) {
    note.startTime = seconds(note.tick);
    note.endTime = seconds(note.end);
  }
  return document;
}

function editMidi(
  document,
  { mode, bpm, transpose = 0, velocity = 100, protectDrums = true, muted = [] },
) {
  const { info } = document;
  if (
    !Number.isInteger(transpose) ||
    Math.abs(transpose) > 24 ||
    !Number.isInteger(velocity) ||
    velocity < 1 ||
    velocity > 200 ||
    typeof protectDrums !== 'boolean'
  )
    throw new MidiError('移调或力度参数无效。');
  if (
    !Array.isArray(muted) ||
    muted.length > info.tracks.length ||
    muted.some((i) => !Number.isInteger(i) || !info.tracks[i]?.notes)
  ) {
    throw new MidiError('静音轨道无效。');
  }
  const excluded = new Set(muted);
  if (info.totalNotes && !info.tracks.some((track) => track.notes && !excluded.has(track.index)))
    throw new MidiError('请至少保留一条有音符的轨道。');
  // Change pitches in place on a private copy, including running status,
  // velocity-zero note-offs and polyphonic pressure. Refuse pitch collisions.
  let bytes = document.buffer;
  if (transpose || velocity !== 100 || excluded.size) {
    bytes = Buffer.from(bytes);
    const silenced = new Map();
    for (const index of excluded) silenced.set(index, new MidiTrackWriter());
    parseMidi(document.buffer, (index, tick, start, end, status, data) => {
      const kind = status >> 4;
      const pitched = kind === 8 || kind === 9 || kind === 10;
      if (excluded.has(index)) {
        if (!pitched)
          silenced.get(index).add(tick, bytes.subarray(start, end), status, data > start);
        return;
      }
      if (!pitched) return;
      if (transpose && !(protectDrums && (status & 15) === 9)) {
        const pitch = bytes[data] + transpose;
        if (pitch < 0 || pitch > 127)
          throw new MidiError('第 ' + (index + 1) + ' 轨移调后超出 MIDI 音域，请减小移调幅度。');
        bytes[data] = pitch;
      }
      if (kind === 9 && bytes[data + 1]) {
        bytes[data + 1] = Math.max(
          1,
          Math.min(127, Math.round((bytes[data + 1] * velocity) / 100)),
        );
      }
    });
    if (excluded.size) {
      const parts = [bytes.subarray(0, document.chunks[0].start)];
      for (const chunk of document.chunks) {
        const writer = silenced.get(chunk.track);
        if (writer) parts.push(...writer.parts());
        else parts.push(bytes.subarray(chunk.start, chunk.end));
      }
      bytes = Buffer.concat(parts);
      if (bytes.length > MAX_FILE_SIZE) throw new MidiError('输出的 MIDI 超过 64 MB。');
    }
  }
  if (mode === 'original') return bytes;
  const edited = excluded.size ? parseMidi(bytes) : { ...document, buffer: bytes };
  return convertMidi(edited, bpm, mode);
}

module.exports = { analyze, editMidi };
