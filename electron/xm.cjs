'use strict';
const {
  MidiError,
  MidiTrackWriter,
  MAX_EVENTS,
  MAX_FILE_SIZE,
  END_OF_TRACK,
  encodeVlq,
} = require('./midi.cjs');

// FastTracker II 1.04 stores patterns first. Keep PCM in the input buffer and
// only read the key maps, volume, pan and relative pitch needed for a score.
function readModule(input) {
  const data = Buffer.isBuffer(input) ? input : Buffer.from(input);
  function check(condition, message = '文件不完整，数据超出边界') {
    if (!condition) throw new MidiError('XM ' + message + '。');
  }
  const bounds = (offset, length) => check(offset >= 0 && offset + length <= data.length);
  const word = (offset) => data.readUInt16LE(offset);
  const dword = (offset) => data.readUInt32LE(offset);
  const text = (offset, length) =>
    data
      .toString('latin1', offset, offset + length)
      .split('\0')[0]
      .replace(/[\x00-\x1f\x7f-\x9f]/g, '')
      .trim();
  check(data.length <= MAX_FILE_SIZE, '文件超过 64 MB');
  bounds(0, 80);
  check(data.toString('latin1', 0, 17) === 'Extended Module: ' && data[37] === 0x1a, '文件头无效');
  check(word(58) === 0x104, '仅支持 1.04 版，请用跟踪器另存为标准 XM');
  const length = word(64),
    channels = word(68),
    patternCount = word(70),
    instrumentCount = word(72);
  const speed = word(76),
    bpm = word(78);
  check(length >= 1 && length <= 256 && dword(60) >= 20 + length, '播放顺序表无效');
  check(
    channels >= 1 && channels <= 64 && patternCount <= 256 && instrumentCount <= 128,
    '通道、模式或乐器数量无效',
  );
  check(speed >= 1 && speed <= 31 && bpm >= 32 && bpm <= 255, '初始速度超出支持范围');
  let offset = 60 + dword(60);
  bounds(0, offset);
  const order = data.subarray(80, 80 + length);
  const patterns = [];
  for (let p = 0; p < patternCount; p++) {
    bounds(offset, 9);
    const header = dword(offset),
      rows = word(offset + 5),
      packed = word(offset + 7);
    check(header >= 9 && data[offset + 4] === 0 && rows >= 1 && rows <= 256, '模式头无效');
    offset += header;
    bounds(offset, packed);
    const end = offset + packed;
    const cells = Buffer.alloc(rows * channels * 5);
    const read = () => {
      check(offset < end, '模式数据被截断');
      return data[offset++];
    };
    if (packed) {
      for (let i = 0; i < cells.length; i += 5) {
        const mask = read();
        if (mask & 128) {
          for (let k = 0; k < 5; k++) if (mask & (1 << k)) cells[i + k] = read();
        } else {
          cells[i] = mask;
          for (let k = 1; k < 5; k++) cells[i + k] = read();
        }
        check(cells[i] <= 97 && cells[i + 1] <= 128, '模式中的音符或乐器编号无效');
      }
    }
    check(offset === end, '模式长度与行数不符');
    patterns.push({ rows, cells });
  }
  const instruments = [null];
  for (let i = 1; i <= instrumentCount; i++) {
    bounds(offset, 29);
    const size = dword(offset),
      count = word(offset + 27);
    check(size >= 29 && count <= 32, '乐器头无效');
    bounds(offset, size);
    const instrument = { name: text(offset + 4, 22), samples: [], keys: [] };
    instruments.push(instrument);
    if (!count) {
      offset += size;
      continue;
    }
    check(size >= 129 && dword(offset + 29) >= 40, '采样头无效');
    const stride = dword(offset + 29);
    instrument.keys = data.subarray(offset + 33, offset + 129);
    offset += size;
    bounds(offset, stride * count);
    let sampleBytes = 0;
    for (let n = 0; n < count; n++, offset += stride) {
      sampleBytes += dword(offset);
      instrument.samples.push({
        name: text(offset + 18, 22),
        volume: Math.min(64, data[offset + 12]),
        pan: data[offset + 15],
        relative: data.readInt8(offset + 16),
      });
    }
    bounds(offset, sampleBytes);
    offset += sampleBytes;
  }
  return { title: text(17, 20), speed, bpm, order, patterns, instruments, channels };
}

const programs = [
  [/bass|bäs/i, 33],
  [/piano|keys/i, 0],
  [/bell|celesta/i, 10],
  [/organ/i, 19],
  [/guit|gtr/i, 25],
  [/violin/i, 40],
  [/cello/i, 42],
  [/string|orche/i, 48],
  [/harp/i, 46],
  [/choir|voice/i, 52],
  [/brass|trump/i, 61],
  [/sax/i, 65],
  [/flute/i, 73],
  [/lead|square/i, 80],
  [/saw/i, 81],
  [/pad/i, 89],
];
const trackName = (value) =>
  Buffer.concat([Buffer.from([255, 3]), encodeVlq(Buffer.byteLength(value)), Buffer.from(value)]);
const velocity = (value) => Math.round((Math.min(64, value) * 127) / 64);
const PPQ = 480;
// Classic XM has 24 tracker ticks per quarter. Fxx speed changes row length,
// while Fxx tempo changes wall-clock time for all subsequent tracker ticks.
const UNIT = PPQ / 24;

function convertXm(input) {
  const { title, order, patterns, instruments, channels, ...initial } = readModule(input);
  let { speed, bpm } = initial;
  let bytes = 14,
    events = 0,
    tick = 0,
    position = 0,
    row = 0,
    visits = 0;
  const warnings = new Set(['XM 已转为多轨 MIDI。音色按名称近似匹配，采样、包络和微调不会写入。']);
  const effectWarning = () => warnings.add('部分效果（如滑音、颤音或音量滑动）已简化。');
  const writer = () => {
    bytes += 8;
    return new MidiTrackWriter((size) => {
      bytes += size;
      if (++events > MAX_EVENTS || bytes > MAX_FILE_SIZE)
        throw new MidiError('XM 展开后超过 MIDI 事件或大小限制。');
    });
  };
  const conductor = writer();
  conductor.add(0, trackName(title || 'XM'));
  conductor.add(0, Buffer.from([255, 88, 4, 4, 2, 24, 8]));
  const states = Array.from({ length: channels }, (_, index) => ({
    channel: (index % 15) + Number(index % 15 >= 9),
    port: Math.floor(index / 15),
    track: null,
    pitch: null,
    instrument: 0,
    volume: 64,
    pan: 128,
    program: -1,
    startRow: 0,
    repeats: 0,
  }));
  const stop = (state, at) => {
    if (state.pitch !== null)
      state.track.add(at, Buffer.from([0x80 + state.channel, state.pitch, 0]));
    state.pitch = null;
  };
  const empty = { rows: 64, cells: Buffer.alloc(64 * channels * 5) };
  let previousBpm = 0,
    globalVolume = 64;
  while (position < order.length) {
    if (++visits > 262144) throw new MidiError('XM 循环展开过长，请简化模式循环后再试。');
    const pattern = patterns[order[position]] ?? empty;
    if (pattern === empty) warnings.add('未定义的模式按 64 行留白处理。');
    if (row >= pattern.rows) row = 0;
    const { cells } = pattern;
    const start = row * channels * 5;
    let jump = null,
      nextRow = null,
      loop = null,
      delay = 0;
    // Resolve global commands before scheduling any delayed notes on this row.
    for (let c = 0; c < channels; c++) {
      const i = start + c * 5,
        effect = cells[i + 3],
        param = cells[i + 4];
      const state = states[c];
      if (effect === 15) {
        if (!param) {
          warnings.add('遇到 F00，已在当前行结束播放。');
          jump = order.length;
        } else if (param < 32) speed = param;
        else bpm = param;
      } else if (effect === 11) jump = param;
      else if (effect === 13) nextRow = 10 * (param >> 4) + (param & 15);
      else if (effect === 16) globalVolume = Math.min(param, 64);
      else if (effect === 14 && param >> 4 === 14) delay = param & 15;
      else if (effect === 14 && param >> 4 === 6) {
        if (!(param & 15)) state.startRow = row;
        else {
          state.repeats = state.repeats ? state.repeats - 1 : param & 15;
          if (state.repeats) loop = state.startRow;
        }
      }
    }
    if (bpm !== previousBpm) {
      const tempo = Buffer.from([255, 81, 3, 0, 0, 0]);
      tempo.writeUIntBE(Math.round(60e6 / bpm), 3, 3);
      conductor.add(tick, tempo);
      previousBpm = bpm;
    }
    for (let c = 0; c < channels; c++) {
      const i = start + c * 5,
        note = cells[i],
        inst = cells[i + 1],
        vol = cells[i + 2];
      const fx = cells[i + 3],
        param = cells[i + 4],
        ext = fx === 14 ? param >> 4 : -1;
      const sub = param & 15,
        wait = ext === 13 ? sub : 0;
      if (wait >= speed) continue;
      if (
        (fx === 0 ? param !== 0 : ![8, 11, 12, 13, 14, 15, 16, 20].includes(fx)) ||
        (fx === 14 && ![6, 12, 13, 14].includes(ext)) ||
        (vol > 80 && vol >> 4 !== 12)
      )
        effectWarning();
      const state = states[c],
        channel = state.channel,
        at = tick + wait * UNIT;
      if (note) stop(state, at);
      if (inst) state.instrument = inst;
      const instrument = instruments[state.instrument];
      const sample = instrument?.samples[instrument.keys[(note || 1) - 1]];
      if (inst) {
        state.volume = sample?.volume ?? 64;
        state.pan = sample?.pan ?? 128;
      }
      if (vol >= 16 && vol <= 80) state.volume = vol - 16;
      if (fx === 12) state.volume = Math.min(64, param);
      if (fx === 8) state.pan = param;
      if (vol >> 4 === 12) state.pan = (vol & 15) * 17;
      if (note && note < 97) {
        const name = instrument?.name || sample?.name || '';
        if (!state.track) {
          state.track = writer();
          state.track.add(
            0,
            trackName('XM ' + String(c + 1).padStart(2, '0') + (name ? ' · ' + name : '')),
          );
          if (state.port) {
            state.track.add(0, Buffer.from([255, 33, 1, state.port]));
            warnings.add('超过 15 个旋律通道，已分配多个 MIDI 端口。播放软件需支持多端口。');
          }
        }
        const program = programs.find(([pattern]) => pattern.test(name))?.[1] ?? 0;
        if (state.program !== program) {
          state.track.add(at, Buffer.from([0xc0 + channel, program]));
          state.program = program;
        }
        const pitch = note + 11 + (sample?.relative ?? 0);
        state.pitch = Math.max(0, Math.min(127, pitch));
        if (state.pitch !== pitch) warnings.add('部分采样移调后的音高已限制在 MIDI 范围。');
      }
      if (state.track) {
        const controller = (id, value) =>
          state.track.add(at, Buffer.from([0xb0 + channel, id, value]));
        if (state.lastPan !== state.pan) {
          controller(10, state.pan >> 1);
          state.lastPan = state.pan;
        }
        if (globalVolume !== (state.globalVolume ?? 64)) {
          controller(7, velocity(globalVolume));
          state.globalVolume = globalVolume;
        }
        // A velocity of zero means note-off in MIDI. Use expression to
        // represent silent attacks and volume changes during held notes.
        if (note && note < 97) state.attack = state.volume || 64;
        if (state.pitch !== null) {
          const expression = Math.min(127, Math.round((127 * state.volume) / state.attack));
          if (expression !== (state.expression ?? 127)) controller(11, expression);
          state.expression = expression;
          if (state.volume > state.attack) effectWarning();
          if (note)
            state.track.add(at, Buffer.from([0x90 + channel, state.pitch, velocity(state.attack)]));
        }
      }
      const cut = ext === 12 ? sub : fx === 20 ? param : speed;
      if (cut < speed) stop(state, tick + cut * UNIT);
    }
    tick += UNIT * speed * (1 + delay);
    if (jump !== null && jump <= position) {
      warnings.add('播放顺序存在回跳，已在首次回跳处结束。');
      break;
    }
    if (jump !== null || nextRow !== null || (loop === null && row + 1 >= pattern.rows)) {
      position = jump ?? position + 1;
      row = nextRow ?? 0;
      for (const state of states) state.startRow = state.repeats = 0;
    } else row = loop ?? row + 1;
  }
  const tracks = [conductor];
  for (const state of states) {
    stop(state, tick);
    if (state.track) tracks.push(state.track);
  }
  if (tracks.length === 1) throw new MidiError('XM 中没有可转换的音符。');
  for (const track of tracks) track.add(tick, END_OF_TRACK);
  const header = Buffer.from([
    77,
    84,
    104,
    100,
    0,
    0,
    0,
    6,
    0,
    1,
    0,
    tracks.length,
    PPQ >> 8,
    PPQ & 255,
  ]);
  return {
    bytes: Buffer.concat([header, ...tracks.flatMap((track) => track.parts())]),
    warnings: [...warnings],
    xm: { title, channels, patterns: patterns.length, instruments: instruments.length - 1 },
  };
}

module.exports = { convertXm };
