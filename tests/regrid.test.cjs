'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { parseMidi: readMidi } = require('midi-file');
const { parseMidi, convertMidi, encodeVlq } = require('../electron/midi.cjs');

const chunk = (id, data) => {
  const header = Buffer.alloc(8);
  header.write(id);
  header.writeUInt32BE(data.length, 4);
  return Buffer.concat([header, data]);
};
const event = (deltaTime, bytes) => Buffer.concat([encodeVlq(deltaTime), Buffer.from(bytes)]);
const tempo = (deltaTime, micros) => {
  const bytes = Buffer.from([0xff, 0x51, 3, 0, 0, 0]);
  bytes.writeUIntBE(micros, 3, 3);
  return event(deltaTime, bytes);
};
const eot = (deltaTime) => event(deltaTime, [0xff, 0x2f, 0]);
function midi(tracks, ppq = 480) {
  const header = Buffer.alloc(6);
  header.writeUInt16BE(tracks.length === 1 ? 0 : 1);
  header.writeUInt16BE(tracks.length, 2);
  header.writeUInt16BE(ppq, 4);
  return Buffer.concat([chunk('MThd', header), ...tracks.map((bytes) => chunk('MTrk', Buffer.concat(bytes)))]);
}
function absolute(track) {
  let tick = 0;
  return track.map(({ deltaTime, ...payload }) => ({ tick: tick += deltaTime, ...payload }));
}

test('fake 120 to 182 regrids delayed note starts and ends while preserving playback time', () => {
  const source = midi([[tempo(0, 500000), event(480, [0x90, 60, 90]), event(480, [60, 0]), eot(480)]]);
  const original = parseMidi(source);
  const converted = convertMidi(original, 182, 'regrid');
  const output = parseMidi(converted);
  const events = absolute(readMidi(converted).tracks[0]);
  assert.equal(events[1].tick, 728);
  assert.equal(events[2].tick, 1456);
  assert.equal(events[3].tick, 2184);
  assert.equal(events[2].running, true);
  assert.equal(events[2].byte9, true);
  assert.ok(Math.abs(output.info.initialBpm - 182) < 0.001);
  assert.ok(Math.abs(output.info.seconds - original.info.seconds) < 0.000002);
  assert.deepEqual(original.buffer, source);
  assert.deepEqual(output.info.notes.map(({ tick, end }) => [tick, end]), [[728, 1456]]);
});

test('missing tempo inserts 182 at zero and scales the implicit 120 BPM segment', () => {
  const source = midi([[event(480, [0x90, 69, 110]), event(480, [0x80, 69, 64]), eot(0)]]);
  const output = convertMidi(parseMidi(source), 182, 'regrid');
  const events = absolute(readMidi(output).tracks[0]);
  assert.equal(events[0].type, 'setTempo');
  assert.equal(events[0].tick, 0);
  assert.equal(events[1].tick, 728);
  assert.equal(events[2].tick, 1456);
  assert.equal(parseMidi(output).info.totalNotes, 1);
});

test('multitrack tempo changes preserve note, controller, lyrics, SysEx and end times', () => {
  const source = midi([
    [tempo(480, 1000000), tempo(480, 250000), eot(480)],
    [event(0, [0xc2, 25]), event(240, [0x92, 60, 100]), event(480, [0xb2, 64, 127]),
      event(240, [0xe2, 1, 64]), event(120, [0xff, 5, 3, 65, 66, 67]),
      event(120, [0xf0, 3, 0x7d, 1, 0xf7]), event(240, [0x82, 60, 64]), eot(240)],
  ]);
  const original = parseMidi(source);
  const converted = convertMidi(original, 182, 'regrid');
  const baseline = readMidi(source), result = readMidi(converted);
  assert.deepEqual(result.header, baseline.header);
  const targetMicros = Math.round(60e6 / 182);
  const originalSeconds = (tick) => (
    Math.min(tick, 480) * 500000 + Math.max(0, Math.min(tick - 480, 480)) * 1000000
      + Math.max(0, tick - 960) * 250000
  ) / 480 / 1e6;
  baseline.tracks.forEach((track, index) => {
    const before = absolute(track);
    const after = absolute(result.tracks[index]).filter((event, order) => !(index === 0 && order === 0));
    assert.equal(after.length, before.length);
    after.forEach(({ tick, ...payload }, eventIndex) => {
      const { tick: originalTick, ...expected } = before[eventIndex];
      if (expected.type === 'setTempo') expected.microsecondsPerBeat = targetMicros;
      assert.deepEqual(payload, expected);
      assert.ok(Math.abs((tick * targetMicros) / 480 / 1e6 - originalSeconds(originalTick)) <= targetMicros / 480 / 2e6 + 1e-12);
    });
  });
  const info = parseMidi(converted).info;
  assert.equal(info.tempoChanges, 0);
  assert.equal(info.totalNotes, original.info.totalNotes);
  assert.ok(Math.abs(info.seconds - original.info.seconds) <= targetMicros / 480 / 2e6);
});

test('regridding preserves extended headers and unknown chunks before, between and after tracks', () => {
  const source = midi([[tempo(0, 500000), eot(480)], [eot(960)]]);
  const parsed = parseMidi(source);
  const extended = Buffer.concat([
    source.subarray(0, 14), Buffer.from([1, 2, 3]), chunk('Xtra', Buffer.from([9, 8, 7])),
    source.subarray(parsed.chunks[0].start, parsed.chunks[0].end), chunk('Test', Buffer.from([6, 5])),
    source.subarray(parsed.chunks[1].start), chunk('Tail', Buffer.from([4])),
  ]);
  extended.writeUInt32BE(9, 4);
  const baseline = parseMidi(extended);
  const output = parseMidi(convertMidi(baseline, 182, 'regrid'));
  assert.deepEqual(output.buffer.subarray(0, 17), extended.subarray(0, 17));
  const extras = (document) => document.chunks.filter((c) => c.id !== 'MTrk').map((c) => document.buffer.subarray(c.start, c.end));
  assert.deepEqual(extras(output), extras(baseline));
  assert.deepEqual(output.chunks.map((c) => c.id), baseline.chunks.map((c) => c.id));
  assert.deepEqual(output.info.tracks.map((t) => t.endTick), [728, 1456]);
});

test('rounds absolute positions without accumulating drift across thousands of short events', () => {
  const source = midi([[tempo(0, 500000), event(0, [0xb0, 1, 0]),
    ...Array.from({ length: 6000 }, (_, i) => event(1, [1, i % 128])), eot(0)]]);
  const output = readMidi(convertMidi(parseMidi(source), 120.01, 'regrid'));
  const events = absolute(output.tracks[0]);
  const targetMicros = Math.round(60e6 / 120.01);
  for (let i = 0; i < 6000; i++) assert.equal(events[i + 2].tick, Math.round((i + 1) * 500000 / targetMicros));
  assert.equal(events.at(-1).tick, 6001);
});

test('uses the complete tempo map and resolves same-tick conflicts consistently across tracks', () => {
  const source = midi([
    [tempo(0, 500000), ...Array.from({ length: 1000 }, (_, i) => tempo(2, i % 2 ? 400000 : 750000)), eot(2000)],
    [tempo(0, 600000), event(4000, [0x90, 60, 90]), eot(0)],
  ]);
  const original = parseMidi(source);
  assert.ok(original.info.tempoMap.length < original.tempoMap.length);
  const output = parseMidi(convertMidi(original, 182, 'regrid'));
  assert.ok(Math.abs(output.info.seconds - original.info.seconds) <= Math.round(60e6 / 182) / 480 / 2e6);
  assert.equal(output.info.notes[0].tick, output.info.tracks[0].endTick);
  assert.equal(output.tempos[0].track, 0);
  assert.ok(output.tempos.every((t) => t.micros === Math.round(60e6 / 182)));
});

test('compression preserves event order when rounded ticks coincide and equal BPM stays identical', () => {
  const source = midi([[tempo(0, 500000), event(1, [0x90, 60, 90]), event(1, [60, 0]), eot(1)]]);
  assert.deepEqual(convertMidi(parseMidi(source), 120, 'regrid'), source);
  const output = absolute(readMidi(convertMidi(parseMidi(source), 4, 'regrid')).tracks[0]);
  assert.deepEqual(output.map((e) => e.tick), [0, 0, 0, 0]);
  assert.deepEqual(output.map((e) => e.type), ['setTempo', 'noteOn', 'noteOff', 'endOfTrack']);
});

test('rejects regridded deltas exceeding the SMF four-byte limit', () => {
  const source = midi([[tempo(0, 500000), eot(0x0fffffff)]]);
  assert.throws(() => convertMidi(parseMidi(source), 182, 'regrid'), /四字节范围/);
});
