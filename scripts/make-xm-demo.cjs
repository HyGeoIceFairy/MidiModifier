'use strict';
// Glass Harbor — an original eight-bar tracker miniature. All waveforms are synthesized.
const { writeFileSync } = require('node:fs');
const path = require('node:path');
const { makeXm } = require('../tests/xm-fixture.cjs');

const chords = [
  [41, 53, 57, 60, 64],
  [40, 52, 55, 60, 64],
  [38, 50, 53, 57, 60],
  [34, 46, 50, 53, 57],
  [41, 53, 57, 60, 64],
  [45, 52, 57, 60, 64],
  [43, 50, 53, 58, 62],
  [36, 52, 55, 58, 62],
];
const tune = [
  [72, 76, 77, 0, 81, 79, 76, 72],
  [67, 72, 76, 79, 0, 76, 72, 0],
  [69, 72, 74, 77, 81, 0, 79, 77],
  [76, 72, 0, 69, 65, 69, 72, 0],
  [72, 76, 77, 81, 84, 0, 81, 79],
  [76, 0, 72, 69, 67, 72, 76, 0],
  [77, 79, 82, 0, 81, 77, 74, 70],
  [72, 76, 79, 82, 0, 79, 77, 76],
];
const empty = [128],
  off = [129, 97];
const note = (pitch, instrument, level) => [135, pitch - 11, instrument, 16 + level];
const patterns = chords.map(([bass, ...keys], bar) =>
  Array.from({ length: 16 }, (_, row) => {
    const beat = Math.floor(row / 2);
    const lead =
      row % 2 ? empty : tune[bar][beat] ? note(tune[bar][beat], 1, beat % 2 ? 36 : 45) : off;
    const low = [0, 6, 10].includes(row)
      ? note(bass + (row === 6 ? 12 : 0), 2, 41)
      : row === 14
        ? off
        : empty;
    const arp = row % 2 ? note(keys[[0, 1, 2, 3, 1, 2, 3, 2][beat]], 3, 23) : off;
    const pad = (i) => (row === 0 ? note(keys[i], 4, 20) : row === 15 ? off : empty);
    const tempo = row === 0 && bar % 2 === 0 ? [152, 15, [114, 108, 114, 120][bar / 2]] : empty;
    return [...lead, ...low, ...arp, ...pad(1), ...pad(3), ...tempo];
  }),
);
const xm = makeXm({
  title: 'Glass Harbor',
  channels: 6,
  patterns,
  instruments: [
    { name: 'Glass Bell', pan: 140, harmonic: 18 },
    { name: 'Warm Bass', harmonic: 25 },
    { name: 'Soft Keys', pan: 80, harmonic: 8 },
    { name: 'Dusk Pad', pan: 168, harmonic: 3 },
  ],
});
if (require.main === module) writeFileSync(path.join(__dirname, '../assets/Glass Harbor.xm'), xm);
module.exports = xm;
