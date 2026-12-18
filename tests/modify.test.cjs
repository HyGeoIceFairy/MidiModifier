'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { parseMidi: read, writeMidi } = require('midi-file');
const { parseMidi, createDemo, MidiError } = require('../electron/midi.cjs');
const { analyze, editMidi } = require('../electron/edits.cjs');
const { convertXm } = require('../electron/xm.cjs');
const { makeXm } = require('./xm-fixture.cjs');

test('bundled Glass Harbor is reproducible and independently readable as a MIDI', () => {
  const xm = require('node:fs').readFileSync(require.resolve('../assets/Glass Harbor.xm'));
  assert.deepEqual(xm, require('../scripts/make-xm-demo.cjs'));
  const { bytes } = convertXm(xm);
  const { tracks } = read(bytes);
  assert.equal(tracks.length, 6);
  assert.equal(tracks.flat().filter((n) => n.type === 'noteOn').length, 157);
});

const start = [49, 1, 0, 0, 0],
  off = [129, 97],
  blank = [128];
const fx = (effect, param) => [152, effect, param];
const score = (options) => {
  const { bytes, warnings } = convertXm(makeXm(options));
  return { ...parseMidi(bytes).info, warnings };
};

test('XM handles both cell encodings, sample key maps, order, key-off and tempo changes', () => {
  const input = makeXm({
    patterns: [
      [start, blank, off],
      [[135, 51, 1, 48], fx(15, 150), off],
    ],
    order: [1, 0, 1],
    relative: -12,
  });
  const result = convertXm(input);
  const parsed = read(result.bytes);
  assert.equal(parsed.header.format, 1);
  assert.equal(parsed.tracks.length, 2);
  assert.deepEqual(
    parsed.tracks[0].filter((e) => e.type === 'setTempo').map((e) => e.microsecondsPerBeat),
    [480000, 400000],
  );
  assert.equal(parsed.tracks[1].find((e) => e.type === 'programChange').programNumber, 10);
  const { info } = parseMidi(result.bytes);
  assert.deepEqual(
    info.notes.map((n) => [n.tick, n.end, n.pitch, n.velocity]),
    [
      [0, 240, 50, 64],
      [360, 600, 48, 95],
      [720, 960, 50, 64],
    ],
  );
  assert.equal(info.endTick, 1080);
  assert.equal(result.xm.title, 'Test song');
});

test('XM resolves row speed, note delay, cut, pattern delay and finite loop', () => {
  const info = score({
    channels: 2,
    patterns: [
      [
        [49, 1, 0, 14, 0xd2, ...fx(15, 4)],
        [...fx(14, 0xc1), ...fx(14, 0xe1)],
        [50, 1, 0, 14, 0x60, 128],
        [153, 97, 14, 0x62, 128],
      ],
    ],
  });
  assert.deepEqual(
    info.notes.map((n) => [n.tick, n.end]),
    [
      [40, 100],
      [240, 320],
      [400, 480],
      [560, 640],
    ],
  );
  assert.equal(info.endTick, 720);
});

test('XM handles breaks and forward jumps, stops infinite order loops', () => {
  const info = score({
    patterns: [[start, fx(11, 2)], [start], [fx(13, 1)], [blank, start, fx(11, 0)]],
  });
  assert.equal(info.endTick, 600);
  assert.equal(info.totalNotes, 2);
  assert.match(info.warnings.join(' '), /回跳/);
});

test('XM skips GM percussion channel and separates additional MIDI ports', () => {
  const info = score({
    channels: 16,
    patterns: [[[...Array.from({ length: 16 }, () => start).flat()]]],
  });
  assert.equal(info.tracks.length, 17);
  assert.ok(info.notes.every((n) => n.channel !== 10));
  assert.match(info.warnings.join(' '), /端口/);
});

test('XM rejects truncated prefixes, corrupt patterns, silent modules and old versions', () => {
  const source = makeXm({ patterns: [[start, off]] });
  for (let i = 0; i < source.length; i++)
    assert.throws(() => convertXm(source.subarray(0, i)), MidiError);
  assert.throws(() => score({ patterns: [[blank]] }), /没有可转换/);
  assert.throws(() => score({ patterns: [[[135, 1]]] }), /截断/);
  source[58] = 3;
  assert.throws(() => convertXm(source), /1.04/);
});

test('transpose protects drums, preserves note-off semantics and clamps velocity', () => {
  const track = [
    { type: 'noteOn', noteNumber: 60, channel: 1, velocity: 100 },
    { type: 'noteOn', noteNumber: 62, channel: 1, velocity: 1 },
    { type: 'noteAftertouch', noteNumber: 62, channel: 1, amount: 30 },
    { type: 'noteOff', noteNumber: 62, channel: 1, velocity: 40 },
    { type: 'noteOff', noteNumber: 60, channel: 1, velocity: 0, byte9: true },
    { type: 'noteOn', noteNumber: 36, channel: 9, velocity: 30 },
    { type: 'noteOff', noteNumber: 36, channel: 9, velocity: 0 },
    { type: 'endOfTrack' },
  ].map((event) => ({ deltaTime: 120, ...event }));
  const source = Buffer.from(
    writeMidi({ header: { format: 0, ticksPerBeat: 480 }, tracks: [track] }, { running: true }),
  );
  const doc = analyze(source);
  const out = read(editMidi(doc, { mode: 'original', transpose: 5, velocity: 200 })).tracks[0];
  assert.deepEqual(
    out.slice(0, 7).map((n) => n.noteNumber),
    [65, 67, 67, 67, 65, 36, 36],
  );
  assert.deepEqual(
    out.slice(0, 7).map((n) => n.velocity),
    [127, 2, undefined, 40, 0, 60, 0],
  );
  assert.equal(out[4].type, 'noteOff');
  assert.equal(
    parseMidi(
      editMidi(doc, { mode: 'original', protectDrums: false, transpose: 12 }),
    ).info.notes.at(-1).pitch,
    48,
  );
  assert.deepEqual(editMidi(doc, { mode: 'original' }), source);
});

test('mute keeps metadata, tempo and silence, and composes with regrid and pitch edits', () => {
  const doc = analyze(createDemo());
  const info = parseMidi(
    editMidi(doc, { mode: 'regrid', bpm: 182, muted: [1], transpose: 12, velocity: 50 }),
  ).info;
  assert.equal(info.totalNotes, 32);
  assert.equal(info.tracks[1].name, 'Soft keys');
  assert.equal(info.notes[0].pitch, 48);
  assert.equal(info.notes[0].velocity, 38);
  assert.ok(Math.abs(info.seconds - doc.info.seconds) < 0.001);
  assert.ok(Math.abs(doc.info.notes.at(-1).endTime - doc.info.seconds) < 0.001);
  for (const invalid of [{ muted: [1, 2] }, { muted: [-1] }, { velocity: 0 }, { transpose: 25 }])
    assert.throws(() => editMidi(doc, { mode: 'original', ...invalid }), MidiError);
  const extreme = analyze(convertXm(makeXm({ patterns: [[[96, 1, 0, 0, 0]]] })).bytes);
  assert.throws(() => editMidi(extreme, { mode: 'original', transpose: 24 }), /音域/);
});
