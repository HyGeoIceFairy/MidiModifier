'use strict';

// Tempo edits preserve event bytes; regridding also rewrites delta times while
// preserving every event's payload, order, running status and unknown chunks.
const MAX_FILE_SIZE = 64 * 1024 * 1024;
const MAX_EVENTS = 2_000_000;
const MAX_TEMPO = 0xffffff;
const MAX_DELTA = 0x0fffffff;
const DEFAULT_TEMPO = 500_000;

class MidiError extends Error {
  constructor(message) {
    super(message);
    this.name = 'MidiError';
  }
}

function need(buffer, offset, count, end = buffer.length) {
  if (offset < 0 || count < 0 || offset + count > end) {
    throw new MidiError('文件内容不完整，或事件长度超出轨道边界。请重新导出 MIDI 后再试。');
  }
}

function vlq(buffer, offset, end) {
  let value = 0;
  for (let n = 0; n < 4; n++) {
    need(buffer, offset, 1, end);
    const byte = buffer[offset++];
    value = value * 128 + (byte & 127);
    if (!(byte & 128)) return { value, offset };
  }
  throw new MidiError('MIDI 的可变长度整数超过 4 字节，文件可能已损坏。');
}

function readText(bytes) {
  const utf8 = new TextDecoder('utf-8', { fatal: true });
  try {
    return utf8
      .decode(bytes)
      .replace(/[\x00-\x1f\x7f]/g, '')
      .slice(0, 160);
  } catch {
    return new TextDecoder('gb18030')
      .decode(bytes)
      .replace(/[\x00-\x1f\x7f]/g, '')
      .slice(0, 160);
  }
}

function hasDuplicatedTrackTail(buffer, { dataStart, end }) {
  const trailing = buffer.length - end;
  if (trailing < 4 || trailing > end - dataStart) return false;
  if (trailing >= 8 && buffer.readUInt32BE(end + 4) <= trailing - 8) return false;
  return buffer.subarray(end).equals(buffer.subarray(end - trailing, end));
}

// Some writers omit the first channel status after a meta event. Insert
// only those missing bytes, leaving deltas, meta payloads and other chunks
// untouched. Offsets in the repair list refer to the original file.
function restoreStatuses(buffer, chunks, fixes) {
  if (buffer.length + fixes.length > MAX_FILE_SIZE)
    throw new MidiError('补全状态字节后文件超过 64 MB。请简化文件后再导入。');
  const output = Buffer.allocUnsafe(buffer.length + fixes.length);
  let from = 0, added = 0;
  for (const chunk of chunks) {
    const before = added;
    while (added < fixes.length && fixes[added].at < chunk.end) {
      const { at, status } = fixes[added];
      buffer.copy(output, from + added, from, at);
      output[at + added] = status;
      added++;
      from = at;
    }
    if (added !== before)
      output.writeUInt32BE(chunk.end - chunk.dataStart + added - before, chunk.start + before + 4);
  }
  buffer.copy(output, from + added, from);
  return output;
}

function parseMidi(input, visitEvent, previewLimit = 1400) {
  return readMidi(input, visitEvent, previewLimit, []);
}

function readMidi(input, visitEvent, previewLimit, fixes) {
  const buffer = Buffer.isBuffer(input) ? input : Buffer.from(input);
  if (buffer.length > MAX_FILE_SIZE)
    throw new MidiError('文件超过 64 MB。请分割或简化 MIDI 后再导入。');
  need(buffer, 0, 14);
  if (buffer.toString('ascii', 0, 4) !== 'MThd')
    throw new MidiError('这不是有效的标准 MIDI 文件（缺少 MThd 文件头）。');
  const headerLength = buffer.readUInt32BE(4);
  if (headerLength < 6) throw new MidiError('MIDI 文件头长度不正确。');
  need(buffer, 8, headerLength);
  const format = buffer.readUInt16BE(8);
  const declaredTracks = buffer.readUInt16BE(10);
  const ppq = buffer.readUInt16BE(12);
  if (format === 2)
    throw new MidiError('暂不支持 Format 2 的独立序列。请在音乐软件中导出为 Format 0 或 1。');
  if (format > 2 || declaredTracks === 0 || (format === 0 && declaredTracks !== 1))
    throw new MidiError('MIDI 格式或轨道数量不正确。');
  if (ppq & 0x8000)
    throw new MidiError(
      '此 MIDI 使用 SMPTE 时间码，速度事件无法直接改变播放时长。请先导出为 PPQ 时间制。',
    );
  if (!ppq) throw new MidiError('MIDI 时间分辨率不能为零。');

  const tracks = [],
    trackNoteKeys = [],
    chunks = [],
    tempos = [],
    warnings = [],
    signatures = [];
  let offset = 8 + headerLength,
    totalEvents = 0,
    totalNotes = 0,
    endTick = 0;
  let sampleSeen = 0;
  const notes = [];
  while (offset < buffer.length) {
    need(buffer, offset, 8);
    const id = buffer.toString('ascii', offset, offset + 4);
    const length = buffer.readUInt32BE(offset + 4);
    const dataStart = offset + 8,
      end = dataStart + length;
    need(buffer, dataStart, length);
    const chunk = { id, start: offset, dataStart, end, track: -1 };
    chunks.push(chunk);
    if (id !== 'MTrk') {
      offset = end;
      continue;
    }
    if (tracks.length >= declaredTracks) throw new MidiError('实际轨道数量超过文件头中的声明。');
    const trackIndex = tracks.length;
    chunk.track = trackIndex;
    const track = {
      index: trackIndex,
      name: '',
      notes: 0,
      channels: new Set(),
      events: 0,
      endTick: 0,
    };
    const activeNotes = new Map();
    const noteKeys = new Set();
    let cursor = dataStart,
      tick = 0,
      running = 0,
      beforeMeta = 0,
      ended = false;
    while (cursor < end) {
      const delta = vlq(buffer, cursor, end);
      cursor = delta.offset;
      tick += delta.value;
      if (!Number.isSafeInteger(tick)) throw new MidiError('MIDI 时间轴过长，无法精确处理。');
      need(buffer, cursor, 1, end);
      let status = buffer[cursor];
      if (status & 0x80) {
        cursor++;
      } else {
        if (!running) {
          if (!beforeMeta || !fixes)
            throw new MidiError(`第 ${trackIndex + 1} 轨存在无效的运行状态。`);
          running = beforeMeta;
          fixes.push({ at: cursor, status: running });
        }
        status = running;
      }
      const dataOffset = cursor;
      totalEvents++;
      track.events++;
      if (totalEvents > MAX_EVENTS)
        throw new MidiError('MIDI 超过 200 万个事件。请简化文件后重试。');
      if (status >= 0x80 && status <= 0xef) {
        running = status;
        const type = status >> 4,
          channel = status & 15;
        const count = type === 0xc || type === 0xd ? 1 : 2;
        need(buffer, cursor, count, end);
        for (let i = 0; i < count; i++)
          if (buffer[cursor + i] & 0x80) throw new MidiError('MIDI 通道事件的数据字节不正确。');
        const pitch = buffer[cursor],
          velocity = buffer[cursor + 1];
        track.channels.add(channel + 1);
        if (type === 9 && velocity > 0) {
          totalNotes++;
          track.notes++;
          const key = channel * 128 + pitch;
          noteKeys.add(key);
          const queue = activeNotes.get(key) || { items: [], head: 0 };
          sampleSeen++;
          // Deterministic reservoir sampling keeps even very large previews bounded.
          const candidate = { tick, end: tick + ppq / 4, pitch, track: trackIndex, velocity, channel: channel + 1 };
          let preview = null;
          if (notes.length < previewLimit) {
            notes.push(candidate);
            preview = candidate;
          } else {
            const slot = (Math.imul(sampleSeen, 2654435761) >>> 0) % sampleSeen;
            if (slot < previewLimit) {
              notes[slot] = candidate;
              preview = candidate;
            }
          }
          queue.items.push(preview);
          activeNotes.set(key, queue);
        } else if (type === 8 || (type === 9 && velocity === 0)) {
          const key = channel * 128 + pitch;
          const queue = activeNotes.get(key);
          const preview = queue && queue.items[queue.head++];
          if (preview) preview.end = Math.max(preview.tick + 1, tick);
          if (queue && queue.head === queue.items.length) activeNotes.delete(key);
        }
        cursor += count;
      } else if (status === 0xff || status === 0xf0 || status === 0xf7) {
        // A previous status is usable only in this track, across meta
        // events alone. SysEx and escape events cancel it unconditionally.
        beforeMeta = status === 0xff ? running || beforeMeta : 0;
        running = 0;
        let meta = -1;
        if (status === 0xff) {
          need(buffer, cursor, 1, end);
          meta = buffer[cursor++];
        }
        const size = vlq(buffer, cursor, end);
        cursor = size.offset;
        need(buffer, cursor, size.value, end);
        if (meta === 0x51) {
          if (size.value !== 3) throw new MidiError('速度事件必须包含 3 字节数据。');
          const micros = buffer.readUIntBE(cursor, 3);
          if (!micros) throw new MidiError('MIDI 中有值为零的速度事件。');
          tempos.push({ tick, micros, offset: cursor, track: trackIndex, order: track.events });
        } else if (meta === 0x03 && !track.name)
          track.name = readText(buffer.subarray(cursor, cursor + size.value));
        else if (meta === 0x58) {
          if (size.value !== 4 || !buffer[cursor] || buffer[cursor + 1] > 7)
            throw new MidiError('MIDI 中的拍号事件不正确。');
          signatures.push({
            tick,
            numerator: buffer[cursor],
            denominator: 2 ** buffer[cursor + 1],
          });
        } else if (meta === 0x2f) {
          if (size.value !== 0) throw new MidiError('轨道结束事件长度不正确。');
          ended = true;
          cursor += size.value;
          if (cursor !== end)
            throw new MidiError('轨道结束标记之后仍有数据。请先用音乐软件重新导出。');
        }
        cursor += size.value;
      } else throw new MidiError(`标准 MIDI 文件中存在不支持的系统状态 0x${status.toString(16)}。`);
      visitEvent?.(trackIndex, tick, delta.offset, cursor, status, dataOffset);
      if (ended) break;
    }
    if (!ended) throw new MidiError(`第 ${trackIndex + 1} 轨缺少结束标记，文件可能已被截断。`);
    if (activeNotes.size) warnings.push(`第 ${trackIndex + 1} 轨有未配对的音符，已保留原始数据。`);
    track.endTick = tick;
    track.channels = [...track.channels];
    const pitchCounts = new Uint8Array(16);
    const pitches = new Set();
    for (const key of noteKeys) {
      pitchCounts[key >> 7]++;
      pitches.add(key & 127);
      if ((key >> 7) !== 9) {
        track.low = Math.min(track.low ?? 127, key & 127);
        track.high = Math.max(track.high ?? 0, key & 127);
      }
    }
    if (pitches.size) {
      track.lowAll = Math.min(...pitches);
      track.highAll = Math.max(...pitches);
    }
    track.notePitchCount = pitches.size;
    track.noteChannels = [];
    pitchCounts.forEach((pitchCount, index) => {
      if (pitchCount) track.noteChannels.push({ channel: index + 1, pitchCount });
    });
    trackNoteKeys.push(Uint16Array.from(noteKeys));
    tracks.push(track);
    endTick = Math.max(endTick, tick);
    offset = end;
    // Some files repeat the end of the last track outside its declared chunk.
    if (tracks.length === declaredTracks && hasDuplicatedTrackTail(buffer, chunk)) {
      warnings.push('文件末尾有重复的轨道数据，导出时会省略重复尾部。');
      break;
    }
  }
  if (tracks.length !== declaredTracks) throw new MidiError('实际轨道数量与 MIDI 文件头不一致。');
  if (fixes?.length) {
    const normalized = restoreStatuses(buffer.subarray(0, offset), chunks, fixes);
    // Strict second pass indexes all edits against the normalized bytes.
    // Do not replay the caller's visitor or attempt another recovery.
    const result = readMidi(normalized, undefined, previewLimit, null);
    result.info.byteLength = buffer.length;
    result.info.warnings = [...new Set([
      `已补全元事件后省略的 ${fixes.length} 个 MIDI 状态字节，原文件未修改。`,
      ...warnings, ...result.info.warnings,
    ])];
    return result;
  }
  tempos.sort((a, b) => a.tick - b.tick || a.track - b.track || a.order - b.order);
  const tempoMap = [{ tick: 0, micros: DEFAULT_TEMPO }];
  for (const tempo of tempos) {
    const last = tempoMap[tempoMap.length - 1];
    if (last.tick === tempo.tick) last.micros = tempo.micros;
    else if (last.micros !== tempo.micros)
      tempoMap.push({ tick: tempo.tick, micros: tempo.micros });
  }
  let seconds = 0;
  for (let i = 0; i < tempoMap.length; i++) {
    const point = tempoMap[i];
    point.seconds = seconds;
    const nextTick = tempoMap[i + 1]?.tick ?? endTick;
    seconds += ((Math.max(0, nextTick - point.tick) / ppq) * point.micros) / 1e6;
  }
  if (!tempos.length) warnings.push('文件没有速度事件，按 MIDI 标准默认 120 BPM 读取。');
  else if (tempos[0].tick > 0) warnings.push('开头没有速度事件，起始速度按默认 120 BPM 读取。');
  if (format === 1 && tempos.some((t) => t.track !== 0))
    warnings.push('部分速度事件位于非指挥轨，已纳入速度分析并保留原始位置。');
  const conflicting = tempos.some(
    (t, i) => i > 0 && t.tick === tempos[i - 1].tick && t.micros !== tempos[i - 1].micros,
  );
  if (conflicting)
    warnings.push('同一时刻有不同速度事件；按轨道顺序采用最后一项，不同播放器可能有差异。');
  if (chunks.some((c) => c.id !== 'MTrk')) warnings.push('文件包含扩展区块，导出时会完整保留。');
  const initialMicros = tempoMap[0].micros;
  const bpms = tempoMap.map((t) => 60e6 / t.micros);
  const displayMap = tempoMap.filter(
    (_, i) => i === 0 || i === tempoMap.length - 1 || i % Math.ceil(tempoMap.length / 256) === 0,
  );
  return {
    buffer: buffer.subarray(0, offset),
    chunks,
    tempos,
    tempoMap,
    trackNoteKeys,
    initialMicros,
    info: {
      format,
      ppq,
      tracks,
      totalEvents,
      totalNotes,
      endTick,
      seconds,
      byteLength: buffer.length,
      initialBpm: 60e6 / initialMicros,
      minBpm: bpms.reduce((a, b) => Math.min(a, b), Infinity),
      maxBpm: bpms.reduce((a, b) => Math.max(a, b), 0),
      tempoCount: tempos.length,
      tempoChanges: tempoMap.length - 1,
      implicitTempo: !tempos.some((t) => t.tick === 0),
      tempoMap: displayMap.map((t) => ({ tick: t.tick, seconds: t.seconds, bpm: 60e6 / t.micros })),
      timeSignature: signatures.filter((s) => s.tick === 0).at(-1) || {
        tick: 0,
        numerator: 4,
        denominator: 4,
      },
      notes: notes.sort((a, b) => a.tick - b.tick),
      warnings: [...new Set(warnings)],
    },
  };
}

function tempoValues(document, bpm, mode) {
  if (
    typeof bpm !== 'number' ||
    !Number.isFinite(bpm) ||
    bpm < 4 ||
    bpm > 999 ||
    Math.abs(bpm * 100 - Math.round(bpm * 100)) > 1e-7
  ) {
    throw new MidiError('目标 BPM 必须介于 4–999，最多保留两位小数。');
  }
  if (!['constant', 'relative', 'regrid'].includes(mode)) throw new MidiError('转换模式不正确。');
  const initial = Math.round(60e6 / bpm);
  const ratio = initial / document.initialMicros;
  const values = document.tempos.map((t) =>
    mode === 'relative' ? Math.round(t.micros * ratio) : initial,
  );
  if (values.some((value) => value < 1 || value > MAX_TEMPO)) {
    throw new MidiError(
      '按比例调整后，部分速度超出 MIDI 可表示的范围。请调整目标 BPM 或使用固定速度。',
    );
  }
  return { initial, values };
}

function convertMidi(document, bpm, mode = 'constant') {
  const { initial, values } = tempoValues(document, bpm, mode);
  const result = Buffer.from(document.buffer);
  for (let i = 0; i < document.tempos.length; i++)
    result.writeUIntBE(values[i], document.tempos[i].offset, 3);
  if (mode === 'regrid') return regridMidi(document, result, initial);
  if (!document.info.implicitTempo) return result;
  // Prepending a zero-delta event leaves the original first delta and every
  // subsequent byte intact. The first channel event already has a status byte.
  const track = document.chunks.find((chunk) => chunk.track === 0);
  const initialEvent = Buffer.from([0, 0xff, 0x51, 3, 0, 0, 0]);
  initialEvent.writeUIntBE(initial, 4, 3);
  result.writeUInt32BE(track.end - track.dataStart + initialEvent.length, track.start + 4);
  return Buffer.concat([
    result.subarray(0, track.dataStart),
    initialEvent,
    result.subarray(track.dataStart),
  ]);
}

function regridMidi(document, patched, targetMicros) {
  // Integrate the complete original tempo map, never its sampled UI preview.
  // Round absolute positions instead of deltas so errors do not accumulate.
  let mappedTick = 0;
  const points = document.tempoMap.map((point, index, map) => {
    if (index) {
      const previous = map[index - 1];
      mappedTick += ((point.tick - previous.tick) * previous.micros) / targetMicros;
    }
    return { ...point, mappedTick };
  });
  const needsTempo = !document.tempos.some((point) => point.track === 0 && point.tick === 0);
  // Each delta can grow by at most three bytes; retain the existing file cap.
  const output = Buffer.allocUnsafe(Math.min(
    MAX_FILE_SIZE,
    patched.length + document.info.totalEvents * 3 + (needsTempo ? 7 : 0),
  ));
  const trackChunks = document.chunks.filter((chunk) => chunk.track >= 0);
  let position = 0, sourcePosition = 0, currentTrack = -1, trackStart = 0;
  let previousTick = 0, pointIndex = 0;
  const append = (bytes) => {
    if (position + bytes.length > output.length)
      throw new MidiError('校正后的 MIDI 超过 64 MB。请分割或简化文件后再导出。');
    bytes.copy(output, position);
    position += bytes.length;
  };
  const finishTrack = () => {
    if (currentTrack >= 0) output.writeUInt32BE(position - trackStart - 8, trackStart + 4);
  };
  parseMidi(document.buffer, (trackIndex, tick, eventStart, eventEnd) => {
    if (trackIndex !== currentTrack) {
      finishTrack();
      const chunk = trackChunks[trackIndex];
      trackStart = position + chunk.start - sourcePosition;
      append(patched.subarray(sourcePosition, chunk.dataStart));
      currentTrack = trackIndex;
      previousTick = 0;
      pointIndex = 0;
      if (trackIndex === 0 && needsTempo) {
        const tempo = Buffer.from([0, 0xff, 0x51, 3, 0, 0, 0]);
        tempo.writeUIntBE(targetMicros, 4, 3);
        append(tempo);
      }
    }
    while (pointIndex + 1 < points.length && points[pointIndex + 1].tick <= tick) pointIndex++;
    const point = points[pointIndex];
    const convertedTick = Math.round(point.mappedTick + ((tick - point.tick) * point.micros) / targetMicros);
    if (!Number.isSafeInteger(convertedTick))
      throw new MidiError('校正后的 MIDI 时间轴过长，无法精确处理。请分割文件或降低目标 BPM。');
    const delta = convertedTick - previousTick;
    if (delta < 0 || delta > MAX_DELTA)
      throw new MidiError('校正后的事件间隔超出 MIDI 的四字节范围。请降低目标 BPM 或缩短轨道留白。');
    append(encodeVlq(delta));
    append(patched.subarray(eventStart, eventEnd));
    previousTick = convertedTick;
    sourcePosition = eventEnd;
  });
  finishTrack();
  append(patched.subarray(sourcePosition));
  return output.subarray(0, position);
}

function encodeVlq(value) {
  const bytes = [value & 127];
  while ((value = Math.floor(value / 128))) bytes.unshift((value & 127) | 128);
  return Buffer.from(bytes);
}

// General MIDI Level 1 percussion names, indexed from note 35.
const GM_DRUMS = [
  'Acoustic Bass Drum', 'Bass Drum 1', 'Side Stick', 'Acoustic Snare', 'Hand Clap',
  'Electric Snare', 'Low Floor Tom', 'Closed Hi-Hat', 'High Floor Tom', 'Pedal Hi-Hat',
  'Low Tom', 'Open Hi-Hat', 'Low-Mid Tom', 'Hi-Mid Tom', 'Crash Cymbal 1', 'High Tom',
  'Ride Cymbal 1', 'Chinese Cymbal', 'Ride Bell', 'Tambourine', 'Splash Cymbal',
  'Cowbell', 'Crash Cymbal 2', 'Vibraslap', 'Ride Cymbal 2', 'Hi Bongo', 'Low Bongo',
  'Mute Hi Conga', 'Open Hi Conga', 'Low Conga', 'High Timbale', 'Low Timbale',
  'High Agogo', 'Low Agogo', 'Cabasa', 'Maracas', 'Short Whistle', 'Long Whistle',
  'Short Guiro', 'Long Guiro', 'Claves', 'Hi Wood Block', 'Low Wood Block',
  'Mute Cuica', 'Open Cuica', 'Mute Triangle', 'Open Triangle',
];

const EMPTY_TEXT = Buffer.from([0xff, 0x01, 0]);
const END_OF_TRACK = Buffer.from([0xff, 0x2f, 0]);
const CONDUCTOR_META = new Set([0x00, 0x02, 0x03, 0x06, 0x07, 0x51, 0x54, 0x58, 0x59]);

class MidiTrackWriter {
  constructor(reserve) {
    this.reserve = reserve;
    this.buffer = Buffer.alloc(0);
    this.length = 0;
    this.events = 0;
    this.tick = 0;
    this.running = 0;
  }

  add(tick, bytes, status = bytes[0], hasStatus = true) {
    // Removing intervening events can leave gaps longer than a single delta.
    while (tick - this.tick > MAX_DELTA) this.add(this.tick + MAX_DELTA, EMPTY_TEXT);
    const delta = encodeVlq(tick - this.tick);
    const insertStatus = !hasStatus && this.running !== status;
    const length = delta.length + Number(insertStatus) + bytes.length;
    this.reserve?.(length, 1);
    const end = this.length + length;
    if (end > MAX_FILE_SIZE) throw new MidiError('输出的 MIDI 超过 64 MB。请简化文件后再导出。');
    if (end > this.buffer.length) {
      const capacity = Math.min(MAX_FILE_SIZE, Math.max(128, end, this.buffer.length * 2));
      const expanded = Buffer.allocUnsafe(capacity);
      this.buffer.copy(expanded, 0, 0, this.length);
      this.buffer = expanded;
    }
    let position = this.length + delta.copy(this.buffer, this.length);
    if (insertStatus) this.buffer[position++] = status;
    bytes.copy(this.buffer, position);
    this.length = end;
    this.events++;
    this.tick = tick;
    this.running = status < 0xf0 ? status : 0;
  }

  parts() {
    const header = Buffer.alloc(8);
    header.write('MTrk');
    header.writeUInt32BE(this.length, 4);
    return [header, this.buffer.subarray(0, this.length)];
  }
}

function splitDrumTrack(document, trackIndex, channel) {
  const { buffer, chunks, info, trackNoteKeys } = document;
  if (!Number.isInteger(trackIndex) || trackIndex < 0 || trackIndex >= info.tracks.length)
    throw new MidiError('请选择要拆分的鼓轨。');
  if (channel !== null && (!Number.isInteger(channel) || channel < 1 || channel > 16))
    throw new MidiError('请选择有效的 MIDI 通道。');
  const track = info.tracks[trackIndex];

  const keys = new Set(trackNoteKeys[trackIndex].filter((key) => channel === null || (key >> 7) + 1 === channel));
  const pitches = new Map();
  for (const key of keys) {
    const pitch = key & 127;
    pitches.set(pitch, (key >> 7) === 9 && pitches.get(pitch) !== false);
  }
  if (pitches.size < 2) throw new MidiError('所选轨道和通道至少需要两种音高才能拆分。');

  const source = chunks.find((chunk) => chunk.track === trackIndex);
  let byteLength = buffer.length - (source.end - source.start);
  let eventCount = info.totalEvents - track.events;
  const reserve = (bytes, events) => {
    byteLength += bytes;
    eventCount += events;
    if (byteLength > MAX_FILE_SIZE) throw new MidiError('拆分后的 MIDI 超过 64 MB。请简化文件后再导出。');
    if (eventCount > MAX_EVENTS) throw new MidiError('拆分后的 MIDI 超过 200 万个事件。请简化文件后再导出。');
  };
  const newTrack = () => {
    reserve(8, 0);
    return new MidiTrackWriter(reserve);
  };
  const drums = new Map();
  for (const [pitch, gm] of [...pitches].sort(([a], [b]) => a - b)) {
    const instrument = gm && GM_DRUMS[pitch - 35];
    const name = Buffer.from(instrument ? `${instrument} (${pitch})` : `Note ${pitch}`);
    const writer = newTrack();
    writer.add(0, Buffer.concat([Buffer.from([0xff, 0x03, name.length]), name]));
    drums.set(pitch, writer);
  }
  // Format 0 can mix drums, melody and tempo in one track. Give the
  // converted Format 1 file a conductor track of its own.
  const conductor = info.format === 0 ? newTrack() : null;
  const remainder = new MidiTrackWriter();
  let keepRemainder = info.format === 1 && trackIndex === 0;
  parseMidi(buffer, (index, tick, start, end, status, dataOffset) => {
    if (index !== trackIndex) return;
    const meta = status === 0xff ? buffer[dataOffset] : -1;
    if (meta === 0x2f) return;
    const bytes = buffer.subarray(start, end);
    const type = status >> 4;
    const hasStatus = dataOffset > start;
    const key = (status & 15) * 128 + buffer[dataOffset];
    if ((type === 8 || type === 9 || type === 0xa) && keys.has(key)) {
      drums.get(key & 127).add(tick, bytes, status, hasStatus);
    } else if (conductor && CONDUCTOR_META.has(meta)) {
      conductor.add(tick, bytes);
    } else {
      // MIDI Port and Device Name are track-scoped routing information.
      const routing = meta === 0x21 || meta === 0x09;
      if (routing) for (const writer of drums.values()) writer.add(tick, bytes);
      if (meta !== 0x03 && !routing) keepRemainder = true;
      remainder.add(tick, bytes, status, hasStatus);
    }
  });
  const replacements = [...(conductor ? [conductor] : []), ...(keepRemainder ? [remainder] : []), ...drums.values()];
  const trackCount = info.tracks.length - 1 + replacements.length;
  if (trackCount > 0xffff) throw new MidiError('拆分后的轨道数量超出 MIDI 格式上限。');
  for (const writer of replacements) writer.add(track.endTick, END_OF_TRACK);
  if (keepRemainder) reserve(8 + remainder.length, remainder.events);

  const header = Buffer.from(buffer.subarray(0, chunks[0].start));
  header.writeUInt16BE(1, 8);
  header.writeUInt16BE(trackCount, 10);
  const parts = [header];
  for (const chunk of chunks) {
    if (chunk === source) parts.push(...replacements.flatMap((writer) => writer.parts()));
    else parts.push(buffer.subarray(chunk.start, chunk.end));
  }
  return { bytes: Buffer.concat(parts, byteLength), splitTracks: drums.size };
}

function createDemo() {
  const header = Buffer.from([0x4d, 0x54, 0x68, 0x64, 0, 0, 0, 6, 0, 1, 0, 3, 1, 0xe0]);
  const makeTrack = (events) => {
    const data = Buffer.concat(events),
      prefix = Buffer.alloc(8);
    prefix.write('MTrk');
    prefix.writeUInt32BE(data.length, 4);
    return Buffer.concat([prefix, data]);
  };
  const metaText = (name) =>
    Buffer.concat([Buffer.from([0, 0xff, 3, Buffer.byteLength(name)]), Buffer.from(name)]);
  const tempo = (delta, micros) => {
    const bytes = Buffer.from([0xff, 0x51, 3, 0, 0, 0]);
    bytes.writeUIntBE(micros, 3, 3);
    return Buffer.concat([encodeVlq(delta), bytes]);
  };
  const end = (delta) => Buffer.concat([encodeVlq(delta), Buffer.from([0xff, 0x2f, 0])]);
  const conductor = makeTrack([
    metaText('Afternoon sketch'),
    tempo(0, 500000),
    Buffer.from([0, 0xff, 0x58, 4, 4, 2, 24, 8]),
    tempo(7680, 555556),
    tempo(7680, 500000),
    end(15360),
  ]);
  const melody = [metaText('Soft keys'), Buffer.from([0, 0xc0, 0])];
  const pitches = [60, 64, 67, 71, 69, 67, 64, 62, 60, 64, 67, 72, 71, 67, 64, 62];
  for (let i = 0; i < 128; i++) {
    melody.push(Buffer.from([0, 0x90, pitches[i % pitches.length], 66 + (i % 4) * 6]));
    melody.push(
      Buffer.concat([encodeVlq(240), Buffer.from([0x80, pitches[i % pitches.length], 0])]),
    );
  }
  melody.push(end(0));
  const bass = [metaText('Warm bass'), Buffer.from([0, 0xc1, 32])];
  for (let i = 0; i < 32; i++) {
    const pitch = [36, 41, 45, 43][Math.floor(i / 4) % 4];
    bass.push(Buffer.from([0, 0x91, pitch, 76]));
    bass.push(Buffer.concat([encodeVlq(960), Buffer.from([0x81, pitch, 0])]));
  }
  bass.push(end(0));
  return Buffer.concat([header, conductor, makeTrack(melody), makeTrack(bass)]);
}

module.exports = {
  parseMidi,
  convertMidi,
  splitDrumTrack,
  tempoValues,
  createDemo,
  encodeVlq,
  MidiError,
  MAX_FILE_SIZE,
  MAX_EVENTS,
  MidiTrackWriter,
  END_OF_TRACK,
};
