'use strict';
// Minimal XM 1.04 writer for tests and the bundled demo, with looped 8-bit samples.
function makeXm({
  patterns,
  order = patterns.map((_, i) => i),
  channels = 1,
  relative = 0,
  volume = 48,
  title = 'Test song',
  instruments = [{ name: 'Glass Bell', volume, relative }],
}) {
  const header = Buffer.alloc(336);
  header.write('Extended Module: ');
  header.write(title, 17, 20);
  header[37] = 26;
  header.write('MidiModifier', 38);
  header.writeUInt16LE(0x104, 58);
  header.writeUInt32LE(276, 60);
  [order.length, 0, channels, patterns.length, instruments.length, 1, 6, 125].forEach((v, i) =>
    header.writeUInt16LE(v, 64 + i * 2),
  );
  header.set(order, 80);
  const chunks = patterns.map((rows) => {
    const data = Buffer.from(rows.flat());
    const prefix = Buffer.alloc(9);
    prefix.writeUInt32LE(9);
    prefix.writeUInt16LE(rows.length, 5);
    prefix.writeUInt16LE(data.length, 7);
    return Buffer.concat([prefix, data]);
  });
  return Buffer.concat([header, ...chunks, ...instruments.map(makeInstrument)]);
}
function makeInstrument({ name, relative = 0, volume = 48, pan = 128, harmonic = 0 }) {
  const instrument = Buffer.alloc(263);
  instrument.writeUInt32LE(263);
  instrument.write(name, 4, 22);
  instrument.writeUInt16LE(1, 27);
  instrument.writeUInt32LE(40, 29);
  const sample = Buffer.alloc(72);
  sample.writeUInt32LE(32);
  sample.writeUInt32LE(32, 8);
  sample[12] = volume;
  sample[14] = 1;
  sample[15] = pan;
  sample.writeInt8(relative, 16);
  let last = 0;
  for (let i = 0; i < 32; i++) {
    const angle = (i * Math.PI) / 16;
    const level = Math.round(90 * Math.sin(angle) + harmonic * Math.sin(3 * angle));
    sample[40 + i] = level - last;
    last = level;
  }
  return Buffer.concat([instrument, sample]);
}
module.exports = { makeXm };
