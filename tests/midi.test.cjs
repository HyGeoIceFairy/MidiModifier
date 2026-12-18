'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { performance } = require('node:perf_hooks');
const {
  parseMidi,
  convertMidi,
  splitDrumTrack,
  createDemo,
  encodeVlq,
  MidiError,
} = require('../electron/midi.cjs');
const { atomicWrite } = require('../electron/files.cjs');
const { parseMidi: independentParse } = require('midi-file');

const chunk = (id, data) => {
  const header = Buffer.alloc(8);
  header.write(id);
  header.writeUInt32BE(data.length, 4);
  return Buffer.concat([header, data]);
};
const event = (tick, bytes) => Buffer.concat([encodeVlq(tick), Buffer.from(bytes)]);
const tempo = (delta, micros) => {
  const bytes = Buffer.from([0xff, 0x51, 3, 0, 0, 0]);
  bytes.writeUIntBE(micros, 3, 3);
  return event(delta, bytes);
};
const eot = (delta) => event(delta, [0xff, 0x2f, 0]);
const track = (events) => chunk('MTrk', Buffer.concat(events));
function midi(tracks, format = tracks.length > 1 ? 1 : 0, ppq = 480, extras = []) {
  const header = Buffer.alloc(6);
  header.writeUInt16BE(format);
  header.writeUInt16BE(tracks.length, 2);
  header.writeUInt16BE(ppq, 4);
  return Buffer.concat([chunk('MThd', header), ...extras, ...tracks]);
}

test('reads multitrack tempo map, notes, signature and integrated duration', () => {
  const data = midi([
    track([
      tempo(0, 500000),
      event(0, [0xff, 0x58, 4, 3, 2, 24, 8]),
      tempo(480, 1000000),
      eot(480),
    ]),
    track([event(0, [0x90, 60, 100]), event(960, [0x80, 60, 0]), eot(0)]),
  ]);
  const parsed = parseMidi(data);
  assert.equal(parsed.info.initialBpm, 120);
  assert.equal(parsed.info.seconds, 1.5);
  assert.equal(parsed.info.totalNotes, 1);
  assert.equal(parsed.info.tracks.length, 2);
  assert.equal(parsed.info.tempoChanges, 1);
  assert.equal(parsed.info.timeSignature.numerator, 3);
  assert.equal(parsed.info.notes[0].end, 960);
});

test('constant conversion changes only existing tempo payload bytes', () => {
  const original = createDemo(),
    parsed = parseMidi(original);
  const converted = convertMidi(parsed, 150, 'constant');
  const expected = Buffer.from(original);
  for (const point of parsed.tempos) expected.writeUIntBE(400000, point.offset, 3);
  assert.deepEqual(converted, expected);
  assert.deepEqual(parsed.buffer, original);
  const output = parseMidi(converted);
  assert.equal(output.info.initialBpm, 150);
  assert.equal(output.info.tempoChanges, 0);
  assert.equal(output.info.totalNotes, parsed.info.totalNotes);
  assert.equal(output.info.endTick, parsed.info.endTick);
  assert.equal(output.info.seconds, (parsed.info.endTick / parsed.info.ppq) * 0.4);
});

test('relative conversion preserves every tempo ratio and note position', () => {
  const input = parseMidi(midi([track([tempo(0, 500000), tempo(480, 1000000), eot(480)])]));
  const output = parseMidi(convertMidi(input, 240, 'relative'));
  assert.deepEqual(
    output.tempos.map((t) => t.micros),
    [250000, 500000],
  );
  assert.equal(output.info.seconds, input.info.seconds / 2);
});

test('missing tempo defaults to 120 and inserts a correct zero-delta tempo', () => {
  const original = midi([track([event(480, [0x90, 60, 127]), event(480, [0x80, 60, 0]), eot(0)])]);
  const input = parseMidi(original),
    converted = convertMidi(input, 60);
  assert.equal(input.info.initialBpm, 120);
  assert.equal(input.info.implicitTempo, true);
  assert.equal(converted.length, original.length + 7);
  const output = parseMidi(converted);
  assert.equal(output.info.initialBpm, 60);
  assert.equal(output.info.seconds, 2);
  assert.equal(output.info.notes[0].tick, 480);
  assert.equal(output.info.notes[0].end, 960);
  assert.deepEqual(converted.subarray(29), original.subarray(22));
});

test('delayed tempo uses default initial tempo and scales the implicit segment', () => {
  const input = parseMidi(midi([track([tempo(480, 1000000), eot(480)])]));
  assert.equal(input.info.initialBpm, 120);
  const output = parseMidi(convertMidi(input, 240, 'relative'));
  assert.equal(output.info.seconds, 0.75);
  assert.deepEqual(
    output.tempos.map((t) => t.micros),
    [250000, 500000],
  );
});

test('tempo at tick zero on a non-conductor track is retained and analyzed', () => {
  const input = parseMidi(midi([track([eot(960)]), track([tempo(0, 1000000), eot(960)])]));
  assert.equal(input.info.initialBpm, 60);
  assert.equal(input.info.implicitTempo, false);
  assert.match(input.info.warnings.join(' '), /非指挥轨/);
  const output = parseMidi(convertMidi(input, 120));
  assert.equal(output.buffer.length, input.buffer.length);
  assert.equal(output.info.seconds, 1);
});

test('same-tick conflicting tempos use deterministic last-in-track order', () => {
  const parsed = parseMidi(midi([track([tempo(0, 500000), tempo(0, 400000), eot(480)])]));
  assert.equal(parsed.info.initialBpm, 150);
  assert.match(parsed.info.warnings.join(' '), /同一时刻/);
});

test('running status and velocity-zero note-off remain byte-identical', () => {
  const bytes = midi([
    track([tempo(0, 500000), event(0, [0x90, 60, 90]), event(480, [60, 0]), eot(0)]),
  ]);
  const parsed = parseMidi(bytes);
  assert.equal(parsed.info.totalNotes, 1);
  assert.equal(parsed.info.notes[0].end, 480);
  const output = convertMidi(parsed, 128);
  const expected = Buffer.from(bytes);
  expected.writeUIntBE(Math.round(60e6 / 128), parsed.tempos[0].offset, 3);
  assert.deepEqual(output, expected);
});

test('recovers an omitted channel status after a loop marker without changing the score', () => {
  const marker = event(1, [0xff, 6, 4, ...Buffer.from('loop')]);
  const make = (explicit) => midi([
    track([
      tempo(0, 500000),
      event(0, [0x99, 42, 80]),
      event(11, [42, 0]),
      marker,
      event(0, [...(explicit ? [0x99] : []), 38, 90]),
      event(12, [38, 0]),
      eot(0),
    ]),
  ]);
  const original = make(false), expected = make(true);
  const seen = [];
  const parsed = parseMidi(original, (track, tick) => seen.push([track, tick]));
  assert.deepEqual(original, make(false));
  assert.deepEqual(parsed.buffer, expected);
  assert.equal(parsed.info.byteLength, original.length);
  assert.equal(parsed.info.totalEvents, seen.length);
  assert.equal(parsed.info.totalNotes, 2);
  assert.match(parsed.info.warnings[0], /补全.*1 个/);
  assert.deepEqual(parseMidi(expected).info.warnings, []);
  assert.deepEqual(parsed.info.notes, parseMidi(expected).info.notes);
  const events = independentParse(parsed.buffer).tracks[0];
  assert.equal(events[3].text, 'loop');
  assert.equal(events[4].channel, 9);
  assert.equal(events[4].running, undefined);
  assert.equal(splitDrumTrack(parsed, 0, 10).splitTracks, 2);
});

test('multiple repairs reindex tempo and tracks while retaining unknown chunks and new statuses', () => {
  const meta = event(0, [0xff, 1, 0]);
  const make = (explicit) => {
    const repeat = (status, ...data) => event(130, explicit ? [status, ...data] : data);
    const data = midi([
      track([
        event(0, [0xc3, 25]), meta, meta, repeat(0xc3, 26),
        tempo(0, 500000), repeat(0xc3, 27), eot(0),
      ]),
      track([
        tempo(0, 600000), event(0, [0x93, 60, 80]), meta, event(0, [0x94, 63, 70]),
        meta, repeat(0x94, 63, 0), event(0, [0x83, 60, 0]), eot(1),
      ]),
    ], 1, 480, [chunk('test', Buffer.of(1, 2, 3))]);
    return Buffer.concat([data, chunk('tail', Buffer.of(4, 5, 6))]);
  };
  const repaired = parseMidi(make(false)), expected = parseMidi(make(true));
  assert.deepEqual(repaired.buffer, expected.buffer);
  assert.deepEqual(repaired.tempos, expected.tempos);
  assert.deepEqual(repaired.chunks, expected.chunks);
  assert.match(repaired.info.warnings[0], /补全.*3 个/);
  for (const mode of ['constant', 'relative', 'regrid']) {
    assert.deepEqual(convertMidi(repaired, 150, mode), convertMidi(expected, 150, mode));
  }
});

test('never invents a status at track start, across SysEx, or for truncated data', () => {
  const marker = event(0, [0xff, 6, 0]);
  const start = event(0, [0x90, 60, 80]), omitted = event(12, [60, 0]);
  const valid = track([start, omitted, eot(0)]);
  assert.throws(() => parseMidi(midi([valid, track([marker, omitted, eot(0)])])), /运行状态/);
  for (const status of [0xf0, 0xf7]) {
    const sys = event(0, [status, 1, 0xf7]);
    const bad = track([start, marker, sys, marker, omitted, eot(0)]);
    assert.throws(() => parseMidi(midi([bad])), /运行状态/);
  }
  assert.throws(() => parseMidi(midi([track([start, marker, event(0, [60])])])), MidiError);
});

test('preserves SysEx, text, controller, program change, pitch bend and unknown chunks', () => {
  const bytes = midi(
    [
      track([
        tempo(0, 500000),
        event(0, [0xf0, 4, 0x7d, 0, 1, 0xf7]),
        event(0, [0xff, 1, 4, 65, 66, 67, 68]),
        event(0, [0xb0, 64, 127]),
        event(0, [0xc0, 25]),
        event(0, [0xe0, 0, 64]),
        eot(480),
      ]),
    ],
    0,
    480,
    [chunk('Xtra', Buffer.from([9, 8, 7]))],
  );
  const parsed = parseMidi(bytes),
    expected = Buffer.from(bytes);
  expected.writeUIntBE(1000000, parsed.tempos[0].offset, 3);
  assert.deepEqual(convertMidi(parsed, 60), expected);
});

test('preserves extended header bytes', () => {
  const input = midi([track([eot(480)])]);
  const extended = Buffer.concat([
    input.subarray(0, 14),
    Buffer.from([1, 2, 3]),
    input.subarray(14),
  ]);
  extended.writeUInt32BE(9, 4);
  assert.deepEqual(convertMidi(parseMidi(extended), 60).subarray(8, 17), extended.subarray(8, 17));
});

test('decimal BPM is rounded only to the MIDI integer-microsecond representation', () => {
  const output = parseMidi(convertMidi(parseMidi(createDemo()), 123.45));
  assert.equal(output.tempos[0].micros, Math.round(60e6 / 123.45));
  assert.ok(Math.abs(output.info.initialBpm - 123.45) < 0.001);
});

test('rejects proportional tempo overflow rather than silently clipping', () => {
  const input = parseMidi(midi([track([tempo(0, 100000), tempo(480, 0xffffff), eot(480)])]));
  assert.throws(() => convertMidi(input, 4, 'relative'), /超出 MIDI/);
  assert.doesNotThrow(() => convertMidi(input, 4, 'constant'));
});

test('rejects invalid target BPM and modes', () => {
  const parsed = parseMidi(createDemo());
  for (const value of [NaN, Infinity, -1, 0, 3.99, 1000, 128.001, '128', null])
    assert.throws(() => convertMidi(parsed, value), MidiError);
  assert.throws(() => convertMidi(parsed, 120, 'unknown'), MidiError);
  for (const value of [4, 999, 120.01]) assert.doesNotThrow(() => convertMidi(parsed, value));
});

test('rejects every truncated prefix of a valid MIDI', () => {
  const sample = createDemo();
  for (let i = 0; i < sample.length; i++)
    assert.throws(() => parseMidi(sample.subarray(0, i)), MidiError, `prefix ${i}`);
});

test('rejects non-MIDI and invalid format/count/division', () => {
  assert.throws(() => parseMidi(Buffer.from('This is not a MIDI file')), /MThd/);
  assert.throws(() => parseMidi(midi([track([eot(0)])], 2)), /Format 2/);
  assert.throws(() => parseMidi(midi([track([eot(0)])], 3)), /格式/);
  assert.throws(() => parseMidi(midi([track([eot(0)]), track([eot(0)])], 0)), /轨道/);
  assert.throws(() => parseMidi(midi([track([eot(0)])], 0, 0xe728)), /SMPTE/);
  assert.throws(() => parseMidi(midi([track([eot(0)])], 0, 0)), /分辨率/);
});

test('rejects malformed events and structural corruption', () => {
  const corrupt = [
    track([Buffer.from([0x80, 0x80, 0x80, 0x80, 0]), eot(0)]),
    track([event(0, [60, 80]), eot(0)]),
    track([event(0, [0x90, 0x80, 80]), eot(0)]),
    track([event(0, [0xff, 0x51, 2, 1, 2]), eot(0)]),
    track([tempo(0, 0), eot(0)]),
    track([event(0, [0xff, 0x58, 4, 4, 9, 24, 8]), eot(0)]),
    track([event(0, [0xff, 0x2f, 1, 0])]),
    track([eot(0), event(0, [0x90, 60, 80])]),
    track([event(0, [0x90, 60, 80])]),
    track([event(0, [0xf1, 1]), eot(0)]),
    track([event(0, [0xf0, 127, 0]), eot(0)]),
  ];
  for (const badTrack of corrupt) assert.throws(() => parseMidi(midi([badTrack])), MidiError);
  const badLength = createDemo();
  badLength.writeUInt32BE(0xffffffff, 18);
  assert.throws(() => parseMidi(badLength), MidiError);
});

test('overlapping same-pitch notes pair in onset order', () => {
  const parsed = parseMidi(
    midi([
      track([
        event(0, [0x90, 60, 90]),
        event(10, [60, 91]),
        event(10, [60, 0]),
        event(10, [60, 0]),
        eot(0),
      ]),
    ]),
  );
  assert.deepEqual(
    parsed.info.notes.map((n) => [n.tick, n.end]),
    [
      [0, 20],
      [10, 30],
    ],
  );
});

test('handles a large score with a bounded preview', (t) => {
  const noteCount = 100000;
  const body = Buffer.alloc(noteCount * 8 + 4);
  for (let i = 0; i < noteCount; i++)
    body.set([0, 0x90, 48 + (i % 36), 90, 24, 0x80, 48 + (i % 36), 0], i * 8);
  body.set([0, 0xff, 0x2f, 0], noteCount * 8);
  const bytes = midi([chunk('MTrk', body)]),
    start = performance.now();
  const parsed = parseMidi(bytes),
    output = parseMidi(convertMidi(parsed, 180));
  t.diagnostic(
    `100,000 notes: parse + convert + reparse ${(performance.now() - start).toFixed(0)} ms`,
  );
  assert.equal(parsed.info.totalNotes, noteCount);
  assert.equal(output.info.totalNotes, noteCount);
  assert.equal(parsed.info.notes.length, 1400);
  assert.equal(output.info.notes.length, 1400);
  assert.equal(output.info.endTick, parsed.info.endTick);
});

test('large tempo map has no argument-spread limit failure', () => {
  const events = [];
  for (let i = 0; i < 150000; i++) events.push(tempo(i ? 1 : 0, i % 2 ? 500000 : 400000));
  events.push(eot(1));
  const parsed = parseMidi(midi([track(events)]));
  assert.equal(parsed.info.tempoChanges, 149999);
  assert.ok(parsed.info.tempoMap.length <= 257);
  assert.equal(parsed.info.minBpm, 120);
  assert.equal(parsed.info.maxBpm, 150);
});

test('atomic save replaces only after a complete flushed write and cleans temporary files', async () => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'tempo-test-'));
  try {
    const destination = path.join(directory, 'output.mid');
    await fs.writeFile(destination, 'old content');
    const bytes = createDemo();
    await atomicWrite(destination, bytes);
    assert.deepEqual(await fs.readFile(destination), bytes);
    assert.deepEqual(await fs.readdir(directory), ['output.mid']);
  } finally {
    await fs.rm(directory, { recursive: true, force: true });
  }
});

test('failed atomic save keeps existing content', async () => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'tempo-test-'));
  try {
    const destination = path.join(directory, 'output.mid');
    await fs.writeFile(destination, 'keep me');
    await assert.rejects(atomicWrite(destination, null));
    assert.equal(await fs.readFile(destination, 'utf8'), 'keep me');
    assert.deepEqual(await fs.readdir(directory), ['output.mid']);
  } finally {
    await fs.rm(directory, { recursive: true, force: true });
  }
});

test('splits Format 0 drums by pitch while keeping the melody and tempo', () => {
  const input = midi([track([
    tempo(0, 500000),
    event(0, [0xc0, 12]),
    event(0, [0x90, 36, 100]),
    event(12, [0x99, 36, 105]),
    event(0, [38, 90]),
    event(0, [0xa9, 38, 40]),
    event(12, [0x99, 36, 0]),
    event(0, [38, 0]),
    event(0, [0x80, 36, 25]),
    tempo(456, 600000),
    eot(480),
  ])]);
  const original = parseMidi(input);
  assert.deepEqual(original.info.tracks[0].noteChannels, [
    { channel: 1, pitchCount: 1 },
    { channel: 10, pitchCount: 2 },
  ]);

  const { bytes, splitTracks } = splitDrumTrack(original, 0, 10);
  const result = independentParse(bytes);
  const converted = parseMidi(bytes);
  assert.equal(splitTracks, 2);
  assert.deepEqual(result.header, { format: 1, numTracks: 4, ticksPerBeat: 480 });
  assert.deepEqual(converted.tempoMap, original.tempoMap);
  assert.equal(converted.info.seconds, original.info.seconds);
  assert.deepEqual(converted.info.tracks.map((t) => t.name), ['', '', 'Bass Drum 1 (36)', 'Acoustic Snare (38)']);

  const absoluteEvents = (events) => {
    let tick = 0;
    return events.map(({ deltaTime, running, ...data }) => ({ tick: tick += deltaTime, ...data }));
  };
  const sourceEvents = absoluteEvents(independentParse(input).tracks[0]);
  for (const [index, pitch] of [[2, 36], [3, 38]]) {
    assert.deepEqual(
      absoluteEvents(result.tracks[index]).filter((e) => e.channel !== undefined),
      sourceEvents.filter((e) => e.channel === 9 && e.noteNumber === pitch),
    );
  }
  assert.deepEqual(
    absoluteEvents(result.tracks[1]).filter((e) => e.channel !== undefined),
    sourceEvents.filter((e) => e.channel === 0),
  );
});

test('recognizes a duplicated tail outside the last track and omits it from exports', () => {
  const ending = Buffer.concat([
    event(20, [0x99, 36, 102]),
    event(40, [0x99, 42, 102]),
    event(20, [0x89, 36, 0]),
    event(40, [0x89, 42, 0]),
    eot(0),
  ]);
  const canonical = midi([track([tempo(0, 500000), ending])]);
  const duplicated = Buffer.concat([canonical, ending]);
  const original = parseMidi(canonical);
  const imported = parseMidi(duplicated);

  assert.deepEqual(imported.buffer, canonical);
  assert.equal(imported.info.byteLength, duplicated.length);
  assert.deepEqual(imported.info.notes, original.info.notes);
  assert.match(imported.info.warnings.join('\n'), /重复的轨道数据/);
  for (const mode of ['constant', 'relative', 'regrid']) {
    assert.deepEqual(convertMidi(imported, 130, mode), convertMidi(original, 130, mode));
  }
  assert.deepEqual(splitDrumTrack(imported, 0, 10), splitDrumTrack(original, 0, 10));
  const differentTail = Buffer.from(duplicated);
  differentTail[differentTail.length - 1] = 1;
  assert.throws(() => parseMidi(differentTail), MidiError);
});

test('replaces a custom drum track and handles a gap larger than one delta', () => {
  const maxDelta = 0x0fffffff;
  const conductor = track([tempo(0, 500000), eot(0)]);
  const melody = track([event(0, [0x90, 60, 80]), event(10, [0x80, 60, 0]), eot(0)]);
  const extra = chunk('Xtra', Buffer.from('extension'));
  const drums = track([
    event(0, [0xff, 0x03, 3, ...Buffer.from('Kit')]),
    event(0, [0xff, 0x21, 1, 2]),
    event(maxDelta, [0x92, 100, 92]),
    event(1, [100, 0]),
    event(1, [117, 95]),
    event(1, [117, 0]),
    eot(20),
  ]);
  const original = parseMidi(midi([conductor, drums, melody], 1, 480, [extra]));
  assert.throws(() => splitDrumTrack(original, 1, 10), MidiError);
  assert.throws(() => splitDrumTrack(original, 3, 3), MidiError);
  const { bytes } = splitDrumTrack(original, 1, 3);
  const output = parseMidi(bytes);
  const rawChunk = ({ start, end }) => bytes.subarray(start, end);
  assert.deepEqual(output.chunks.filter(({ id }) => id === 'Xtra').map(rawChunk), [extra]);
  assert.deepEqual(output.chunks.filter(({ track }) => track === 0 || track === 3).map(rawChunk), [conductor, melody]);
  assert.deepEqual(output.info.tracks.map((t) => t.name), ['', 'Note 100', 'Note 117', '']);
  assert.deepEqual(output.info.notes.filter(({ track }) => track === 1 || track === 2).map(({ tick, end }) => [tick, end]), [
    [maxDelta, maxDelta + 1],
    [maxDelta + 2, maxDelta + 3],
  ]);
  const standardChunks = output.chunks.filter(({ id }) => id === 'MTrk').map(rawChunk);
  const [, first, second] = independentParse(Buffer.concat([bytes.subarray(0, 14), ...standardChunks])).tracks;
  for (const instrument of [first, second]) {
    assert.equal(instrument.find((event) => event.type === 'portPrefix').port, 2);
  }
});
