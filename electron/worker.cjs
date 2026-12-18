'use strict';
const { parentPort } = require('node:worker_threads');
const { parseMidi, splitDrumTrack, createDemo } = require('./midi.cjs');
const { analyze, editMidi } = require('./edits.cjs');
const { convertXm } = require('./xm.cjs');
let current = null;

parentPort.on('message', ({ jobId, type, id, bytes, xm, options }) => {
  try {
    if (type === 'unload') {
      if (current?.id === id) current = null;
      return;
    }
    if (type === 'analyze' || type === 'demo') {
      const module = xm ? convertXm(bytes) : null;
      const parsed = analyze(type === 'demo' ? createDemo() : (module?.bytes ?? bytes));
      if (module) {
        parsed.info.xm = module.xm;
        parsed.info.warnings.push(...module.warnings);
      }
      current = { id, parsed };
      parentPort.postMessage({ jobId, result: parsed.info });
    } else if (type === 'convert') {
      if (!current || id !== current.id) throw new Error('当前文件已变更，请重新导入后再导出。');
      const converted =
        options.mode === 'split'
          ? splitDrumTrack(current.parsed, options.trackIndex, options.channel)
          : { bytes: editMidi(current.parsed, options) };
      const verified = parseMidi(converted.bytes);
      const output = Uint8Array.from(converted.bytes);
      parentPort.postMessage(
        {
          jobId,
          result: { bytes: output, info: verified.info, splitTracks: converted.splitTracks },
        },
        [output.buffer],
      );
    } else throw new Error('无法识别此操作。');
  } catch (error) {
    parentPort.postMessage({ jobId, error: error.message || 'MIDI 处理失败。' });
  }
});
