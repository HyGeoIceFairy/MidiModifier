import { useRef, useState } from 'react';
import {
  Download,
  Minus,
  Plus,
  Redo2,
  RotateCcw,
  SlidersHorizontal,
  Undo2,
  ArrowRight,
  Timer,
  Piano,
  MousePointerClick,
} from 'lucide-react';
import { clock, defaults, fill, formatBpm, plan, signed, type useEdits } from './music';
import type { MidiInfo, Mode } from './types';

const modes = [
  ['original', '原速', '保留原始速度', '保留原曲的所有速度变化。'],
  ['constant', '固定', '统一为固定速度', '用目标 BPM 统一整首曲子的速度。'],
  ['relative', '比例', '保留变速，按比例调整', '按起始 BPM 等比例调整所有变速。'],
  ['regrid', '校正', '校正假 BPM，保持时长', '重算拍点，保持原曲播放时长。'],
] as const;

function Stepper({
  name,
  value,
  min,
  max,
  onChange,
  children,
}: {
  name: string;
  value: number;
  min: number;
  max: number;
  onChange: (v: number) => void;
  children: React.ReactNode;
}) {
  return (
    <div className="stepper">
      <button
        className="icon"
        disabled={value <= min}
        aria-label={'减少 1 ' + name}
        onClick={() => onChange(value - 1)}
      >
        <Minus size={16} />
      </button>
      {children}
      <button
        className="icon"
        disabled={value >= max}
        aria-label={'增加 1 ' + name}
        onClick={() => onChange(value + 1)}
      >
        <Plus size={16} />
      </button>
    </div>
  );
}

export default function Inspector({
  info,
  edits,
  locked,
  save,
  focus,
}: {
  info: MidiInfo;
  edits: ReturnType<typeof useEdits>;
  locked: boolean;
  save: () => void;
  focus: string;
}) {
  const { changes, update, move, canUndo, canRedo } = edits;
  const { mode, target, transpose, velocity, protectDrums } = changes;
  const { speed, seconds, error, activeNotes } = plan(info, changes);
  const value = Number(target) || 0;
  const sliderMax = Math.max(300, Math.min(999, Math.ceil(value)));
  const taps = useRef<number[]>([]);
  const [tapping, setTapping] = useState(false);
  function select(mode: Mode) {
    update(mode === 'original' ? { mode, target: formatBpm(info.initialBpm) } : { mode });
    if (mode !== 'original') localStorage.setItem('tempo-mode', mode);
  }
  function setTarget(target: string, group = '') {
    const saved = localStorage.getItem('tempo-mode');
    const savedMode = saved === 'relative' || saved === 'regrid' ? saved : 'constant';
    update({ mode: mode === 'original' ? savedMode : mode, target }, group);
  }
  const bpm = (v: number, group = '') => setTarget(formatBpm(Math.max(4, Math.min(999, v))), group);
  function tap() {
    const now = performance.now();
    if (now - taps.current.at(-1)! > 2500) taps.current = [];
    const times = (taps.current = [...taps.current, now].slice(-6));
    setTapping(times.length === 1);
    if (times.length > 1) bpm(Math.round((60000 * (times.length - 1)) / (now - times[0])), 'tap');
    else
      window.setTimeout(() => {
        if (taps.current === times) setTapping(false);
      }, 2500);
  }
  return (
    <aside className="panel inspector">
      <div className="section-head">
        <h2>
          <SlidersHorizontal size={17} />
          编辑参数
        </h2>
        <div className="commands">
          <button
            className="icon"
            aria-label="撤销"
            title="撤销 (Ctrl Z)"
            disabled={!canUndo}
            onClick={() => move(-1)}
          >
            <Undo2 size={16} />
          </button>
          <button
            className="icon"
            aria-label="重做"
            title="重做 (Ctrl Y)"
            disabled={!canRedo}
            onClick={() => move(1)}
          >
            <Redo2 size={16} />
          </button>
          <button
            className="icon"
            aria-label="全部还原"
            title="还原全部参数与轨道"
            onClick={() => update(defaults(info))}
          >
            <RotateCcw size={15} />
          </button>
        </div>
      </div>
      <div className="options">
        <div className="field">
          <h3>
            <Timer size={16} />
            速度
          </h3>
          <select
            className="presets"
            aria-label="常用 BPM"
            value=""
            onChange={(e) => bpm(+e.target.value)}
          >
            <option disabled value="">
              常用 BPM
            </option>
            {[80, 100, 120, 128, 140, 160].map((v) => (
              <option key={v} value={v}>
                {v} BPM
              </option>
            ))}
          </select>
          <button className="text" title="跟随节奏连续点击，自动估算 BPM" onClick={tap}>
            <MousePointerClick size={14} />
            {tapping ? '继续点击' : '点击测速'}
          </button>
        </div>
        <div className="tempo-box">
          <Stepper name="BPM" min={4} max={999} value={value} onChange={bpm}>
            <div>
              <input
                type="text"
                autoFocus={focus === 'tempo'}
                aria-label="目标 BPM"
                inputMode="decimal"
                autoComplete="off"
                spellCheck={false}
                maxLength={7}
                value={target}
                onChange={(e) => setTarget(e.target.value, 'typing')}
                onFocus={(e) => e.target.select()}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') e.currentTarget.blur();
                  if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
                    e.preventDefault();
                    bpm(value + (e.key === 'ArrowUp' ? 1 : -1) * (e.shiftKey ? 10 : 1));
                  }
                }}
              />
              <span>BPM</span>
            </div>
          </Stepper>
        </div>
        <input
          type="range"
          aria-label="拖动调整 BPM"
          min="4"
          max={sliderMax}
          style={fill(value, sliderMax, 4)}
          value={value}
          onChange={(e) => setTarget(e.target.value, 'speed')}
        />
        <div className="chips">
          {[0.5, 0.75, 1, 1.25, 1.5, 2].map((f) => (
            <button
              key={f}
              aria-label={f === 2 ? '2× 倍速' : f === 0.5 ? '½ 半速' : undefined}
              aria-pressed={formatBpm(info.initialBpm * f) === target}
              onClick={() => bpm(info.initialBpm * f)}
            >
              {f}×
            </button>
          ))}
        </div>
        <div className="tabs modes">
          {modes.map(([key, label, title]) => (
            <button
              key={key}
              aria-label={title}
              title={title}
              aria-pressed={mode === key}
              onClick={() => select(key)}
            >
              {label}
            </button>
          ))}
        </div>
        <p className="explain">
          {mode === 'regrid'
            ? '请导入原始 MIDI。导出后将 FL 工程 BPM 设为 ' + (error ? '目标值' : target) + '。'
            : modes.find((m) => m[0] === mode)![3]}
        </p>
        <div className="divider" />
        <div className="field">
          <h3>
            <Piano size={16} />
            移调
          </h3>
          <Stepper
            name="半音"
            min={-24}
            max={24}
            value={transpose}
            onChange={(n) => update({ transpose: n })}
          >
            <strong>{signed(transpose)} 半音</strong>
          </Stepper>
        </div>
        <input
          type="range"
          autoFocus={focus === 'notes'}
          min="-24"
          max="24"
          aria-label="移调半音"
          style={fill(transpose, 24, -24)}
          value={transpose}
          onChange={(e) => update({ transpose: +e.target.value }, 'pitch')}
        />
        <div className="quick-pitch">
          <label>
            <input
              type="checkbox"
              checked={protectDrums}
              onChange={(e) => update({ protectDrums: e.target.checked })}
            />
            跳过鼓组 (CH 10)
          </label>
          {[-12, 0, 12].map((v) => (
            <button key={v} onClick={() => update({ transpose: v })} aria-pressed={transpose === v}>
              {signed(v)}
            </button>
          ))}
        </div>
        <div className="field velocity">
          <h3>音符力度</h3>
          <button className="text" title="还原为 100%" onClick={() => update({ velocity: 100 })}>
            {velocity}% <RotateCcw size={12} />
          </button>
        </div>
        <input
          type="range"
          min="1"
          max="200"
          aria-label="音符力度"
          style={fill(velocity, 200, 1)}
          value={velocity}
          onChange={(e) => update({ velocity: +e.target.value }, 'gain')}
        />
      </div>
      <div className="export">
        {error ? (
          <p className="input-error" role="alert">
            {error}
          </p>
        ) : (
          <>
            <div className="export-comparison">
              <span>预计时长</span>
              <strong>{clock(info.seconds)}</strong>
              <ArrowRight size={14} />
              <strong>{clock(seconds)}</strong>
            </div>
            <div className="export-info">
              <span>播放速度</span>
              <strong>{speed.toFixed(2)}×</strong>
              <span>{activeNotes.toLocaleString()} 个音符</span>
            </div>
          </>
        )}
        <button
          className="primary"
          aria-label="导出 MIDI"
          disabled={locked || !!error}
          onClick={save}
        >
          <Download size={17} />
          导出 MIDI<kbd>Ctrl ⇧ S</kbd>
        </button>
      </div>
    </aside>
  );
}
