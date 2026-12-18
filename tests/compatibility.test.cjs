'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { parseMidi: independentParse, writeMidi: independentWrite } = require('midi-file');
const { parseMidi, convertMidi, createDemo } = require('../electron/midi.cjs');

function removeTempos(track) {
  return track.filter((event) => event.type !== 'setTempo');
}

test('converted files are independently readable and non-tempo events are exactly preserved', () => {
  const generated = Buffer.from(
    independentWrite({
      header: { format: 1, numTracks: 2, ticksPerBeat: 960 },
      tracks: [
        [
          { deltaTime: 0, meta: true, type: 'trackName', text: 'Conductor' },
          { deltaTime: 0, meta: true, type: 'setTempo', microsecondsPerBeat: 500000 },
          {
            deltaTime: 0,
            meta: true,
            type: 'timeSignature',
            numerator: 6,
            denominator: 8,
            metronome: 24,
            thirtyseconds: 8,
          },
          { deltaTime: 1920, meta: true, type: 'setTempo', microsecondsPerBeat: 750000 },
          { deltaTime: 1920, meta: true, type: 'setTempo', microsecondsPerBeat: 400000 },
          { deltaTime: 1920, meta: true, type: 'endOfTrack' },
        ],
        [
          { deltaTime: 0, meta: true, type: 'trackName', text: 'Piano' },
          { deltaTime: 0, type: 'programChange', channel: 0, programNumber: 4 },
          { deltaTime: 0, type: 'controller', channel: 0, controllerType: 64, value: 127 },
          { deltaTime: 0, type: 'noteOn', channel: 0, noteNumber: 60, velocity: 90 },
          { deltaTime: 960, type: 'noteOff', channel: 0, noteNumber: 60, velocity: 64 },
          { deltaTime: 0, type: 'pitchBend', channel: 0, value: 300 },
          { deltaTime: 0, meta: true, type: 'lyrics', text: 'hello' },
          { deltaTime: 4800, meta: true, type: 'endOfTrack' },
        ],
      ],
    }),
  );
  for (const input of [generated, createDemo()]) {
    const baseline = independentParse(input),
      parsed = parseMidi(input);
    for (const mode of ['constant', 'relative']) {
      const output = independentParse(convertMidi(parsed, 156.75, mode));
      assert.deepEqual(output.header, baseline.header);
      assert.deepEqual(output.tracks.map(removeTempos), baseline.tracks.map(removeTempos));
      const values = output.tracks
        .flat()
        .filter((event) => event.type === 'setTempo')
        .map((event) => event.microsecondsPerBeat);
      assert.equal(values[0], Math.round(60e6 / 156.75));
      if (mode === 'constant') assert.ok(values.every((value) => value === values[0]));
    }
  }
});

test('independent parser confirms inserted tempo does not shift delayed notes', () => {
  const input = Buffer.from(
    independentWrite({
      header: { format: 0, numTracks: 1, ticksPerBeat: 480 },
      tracks: [
        [
          { deltaTime: 480, type: 'noteOn', channel: 2, noteNumber: 69, velocity: 110 },
          { deltaTime: 480, type: 'noteOff', channel: 2, noteNumber: 69, velocity: 0 },
          { deltaTime: 0, meta: true, type: 'endOfTrack' },
        ],
      ],
    }),
  );
  const converted = independentParse(convertMidi(parseMidi(input), 80));
  assert.equal(converted.tracks[0][0].type, 'setTempo');
  assert.equal(converted.tracks[0][0].deltaTime, 0);
  assert.deepEqual(removeTempos(converted.tracks[0]), independentParse(input).tracks[0]);
});
