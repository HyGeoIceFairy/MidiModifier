import { memo, useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  ChartNoAxesColumnIncreasing,
  Pause,
  Play,
  Repeat,
  SkipBack,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import { clock, colorOf, defaults, fill, formatBpm, preview, type Preview } from './music';
import type { Changes, MidiInfo } from './types';
import { usePlayer, type Region } from './usePlayer';

const pitchNames = ['C', 'C♯', 'D', 'D♯', 'E', 'F', 'F♯', 'G', 'G♯', 'A', 'A♯', 'B'];

function fractionAt(event: React.PointerEvent<HTMLDivElement>) {
  const box = event.currentTarget.getBoundingClientRect();
  return Math.max(0, Math.min(1, (event.clientX - box.left - 44) / (box.width - 44)));
}

const Roll = memo(function Roll({ score, light }: { score: Preview; light: boolean }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const [hint, setHint] = useState<{ x: number; y: number; text: string } | null>(null);
  useEffect(() => {
    setHint(null);
    const canvas = ref.current!;
    const ctx = canvas.getContext('2d')!;
    const draw = () => {
      const width = canvas.clientWidth,
        height = canvas.clientHeight,
        scale = window.devicePixelRatio;
      canvas.width = width * scale;
      canvas.height = height * scale;
      ctx.scale(scale, scale);
      let low = 127,
        high = 0;
      for (const n of score.notes) {
        low = Math.min(low, n.pitch);
        high = Math.max(high, n.pitch);
      }
      if (!score.notes.length) {
        low = 48;
        high = 72;
      }
      const range = Math.max(20, high - low + 7);
      const top = high + Math.floor((range - high + low) / 2);
      const step = height / range;
      const x = (time: number) => 44 + ((width - 44) * time) / (score.seconds || 1);
      const key = (p: number) => (top - p) * step;
      const line = light ? '#18203a0e' : '#ffffff09';
      ctx.font = '10px Consolas, monospace';
      ctx.textBaseline = 'middle';
      for (let p = top; p > top - range; p--) {
        const y = key(p);
        if ([1, 3, 6, 8, 10].includes((p + 120) % 12)) {
          ctx.fillStyle = light ? '#183a5007' : '#00000022';
          ctx.fillRect(44, y, width, step);
          ctx.fillStyle = light ? '#cbd4e0' : '#373a45';
          ctx.fillRect(1, y, 21, Math.max(1, step - 0.7));
        }
        if (p % 12 === 0) {
          ctx.fillStyle = light ? '#5b6071' : '#a0a3b1';
          ctx.fillText('C' + (p / 12 - 1), 9, y + step / 2);
        }
        ctx.fillStyle = line;
        ctx.fillRect(44, y, width, p % 12 === 0 ? 1.4 : 0.55);
      }
      for (let i = 0; i < 32; i++) {
        ctx.fillStyle = i % 4 === 0 ? (light ? '#19244022' : '#ffffff17') : line;
        ctx.fillRect(44 + (i * (width - 44)) / 32, 0, 1, height);
      }
      const h = Math.max(2, step * 0.84);
      const widthOf = (note: Preview['notes'][number]) =>
        Math.max(1.6, x(note.end) - x(note.start) - 0.8);
      canvas.onpointermove = (event) => {
        const { offsetX, offsetY } = event;
        if (event.buttons) {
          setHint(null);
          return;
        }
        const note = score.notes.findLast(
          (n) =>
            Math.abs(key(n.pitch) + step / 2 - offsetY) < Math.max(3, h / 2) &&
            x(n.start) - 1 <= offsetX &&
            x(n.start) + widthOf(n) + 1 >= offsetX,
        );
        if (!note) {
          setHint(null);
          return;
        }
        const pitch = pitchNames[note.pitch % 12] + (Math.floor(note.pitch / 12) - 1);
        setHint({
          x: Math.min(width - 226, Math.max(4, offsetX - 100)),
          y: offsetY > 48 ? offsetY - 18 : offsetY + 40,
          text:
            pitch +
            ' · 轨 ' +
            (note.track + 1) +
            ' · 力度 ' +
            note.velocity +
            ' · ' +
            Math.round((note.end - note.start) * 1000) +
            ' ms',
        });
      };
      for (const note of score.notes) {
        ctx.fillStyle = colorOf(note.track);
        ctx.globalAlpha = 0.58 + note.velocity / 310;
        ctx.beginPath();
        ctx.roundRect(x(note.start), key(note.pitch) + (step - h) / 2, widthOf(note), h, 1.7);
        ctx.fill();
      }
    };
    const observer = new ResizeObserver(draw);
    observer.observe(canvas);
    draw();
    return () => {
      observer.disconnect();
      canvas.onpointermove = null;
    };
  }, [score, light]);
  return (
    <>
      <canvas
        ref={ref}
        role="img"
        aria-label="MIDI 音符时间轴预览"
        onPointerLeave={() => setHint(null)}
        onPointerDown={() => setHint(null)}
      />
      {hint && (
        <span className="note-hint" role="tooltip" style={{ left: hint.x, top: hint.y }}>
          {hint.text}
        </span>
      )}
    </>
  );
});

const Tempo = memo(function Tempo({ info, changes }: { info: MidiInfo; changes: Changes }) {
  const bpm = Number(changes.target) || info.initialBpm;
  const target = (v: number) =>
    changes.mode === 'original'
      ? v
      : changes.mode === 'relative'
        ? (v * bpm) / info.initialBpm
        : bpm;
  const high = Math.max(info.maxBpm, target(info.maxBpm)),
    low = Math.min(info.minBpm, target(info.minBpm));
  const y = (v: number) => (high === low ? 85 : 145 - ((v - low) / (high - low)) * 120);
  const curve = (after: boolean) =>
    info.tempoMap
      .map((point, i) => {
        const v = y(after ? target(point.bpm) : point.bpm);
        const fraction =
          changes.mode === 'constant'
            ? point.tick / (info.endTick || 1)
            : point.seconds / (info.seconds || 1);
        return i === 0 ? 'M0 ' + v : ' H ' + 600 * fraction + ' V ' + v;
      })
      .join('') + ' H600';
  return (
    <div className="curve">
      <span>{formatBpm(high)}</span>
      <span>{formatBpm(low)}</span>
      <svg
        viewBox="0 0 600 170"
        preserveAspectRatio="none"
        role="img"
        aria-label="原始速度与目标速度对比"
      >
        <path d={curve(false)} stroke="var(--purple)" strokeWidth="2" strokeDasharray="6 4" />
        <path d={curve(true)} stroke="var(--mint)" strokeWidth="2.4" />
      </svg>
    </div>
  );
});

export default function Timeline({
  info,
  changes,
  blocked,
  light,
  modal,
}: {
  info: MidiInfo;
  changes: Changes;
  blocked: boolean;
  light: boolean;
  modal: boolean;
}) {
  const [tab, setTab] = useState<'notes' | 'tempo'>('notes');
  const [original, setOriginal] = useState(false);
  const current = useMemo(
    () => (original || blocked ? defaults(info) : changes),
    [info, original, changes, blocked],
  );
  const score = useMemo(() => preview(info, current), [info, current]);
  const player = usePlayer(score, modal || (blocked && !original));
  const { position, playing, seek } = player;
  const anchor = useRef<number | null>(null);
  const [draft, setDraft] = useState<Region | null>(null);
  const selection = draft ?? player.region;
  function rangeAt(e: React.PointerEvent<HTMLDivElement>): Region | null {
    if (anchor.current === null || player.disabled) return null;
    const a = anchor.current,
      b = fractionAt(e);
    const span = Math.abs(a - b);
    if (span * score.seconds < 0.1 || span * (e.currentTarget.clientWidth - 44) < 5) return null;
    return [Math.min(a, b), Math.max(a, b)];
  }
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (!modal && e.key === 'Escape' && player.region) player.select(null);
      if (
        modal ||
        e.repeat ||
        e.ctrlKey ||
        e.metaKey ||
        (e.target as HTMLElement)?.matches('input, select, textarea')
      )
        return;
      if (e.code === 'Space') {
        e.preventDefault();
        player.toggle();
      }
      if (e.code === 'Home') {
        e.preventDefault();
        player.stop();
      }
    };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  });
  return (
    <section className="panel timeline">
      <div className="section-head">
        <h2>
          <Activity size={18} />
          乐谱预览
        </h2>
        <div className="tabs">
          <button aria-pressed={tab === 'notes'} onClick={() => setTab('notes')}>
            <ChartNoAxesColumnIncreasing size={14} />
            音符
          </button>
          <button aria-pressed={tab === 'tempo'} onClick={() => setTab('tempo')}>
            速度
          </button>
        </div>
        <div className="tabs compare">
          <button aria-pressed={original} onClick={() => setOriginal(true)}>
            原曲
          </button>
          <button aria-pressed={!original} onClick={() => setOriginal(false)} disabled={blocked}>
            修改后
          </button>
        </div>
      </div>
      <div
        className="chart"
        onPointerDown={(e) => {
          if (e.button !== 0 || !e.isPrimary) return;
          e.currentTarget.setPointerCapture(e.pointerId);
          anchor.current = fractionAt(e);
          (document.activeElement as HTMLElement)?.blur();
        }}
        onPointerMove={(e) => {
          if (anchor.current !== null && e.isPrimary) setDraft(rangeAt(e));
        }}
        onPointerUp={(e) => {
          if (anchor.current === null || !e.isPrimary) return;
          const range = rangeAt(e);
          if (range) player.select(range);
          else seek(fractionAt(e));
          anchor.current = null;
          setDraft(null);
        }}
        onLostPointerCapture={() => {
          anchor.current = null;
          setDraft(null);
        }}
      >
        <div className="ruler">
          {Array.from({ length: 5 }, (_, i) => (
            <span key={i}>{clock((score.seconds * i) / 4)}</span>
          ))}
        </div>
        {tab === 'notes' ? (
          <Roll score={score} light={light} />
        ) : (
          <Tempo info={info} changes={current} />
        )}
        <div className="cursor-wrap">
          {selection && (
            <div
              className="loop-band"
              style={{
                left: selection[0] * 100 + '%',
                width: (selection[1] - selection[0]) * 100 + '%',
              }}
            />
          )}
          <i style={{ left: position * 100 + '%' }} />
        </div>
      </div>
      <div className="chart-caption">
        {selection ? (
          <button
            className="text loop-info"
            aria-label="清除循环选区"
            title="清除循环选区 (Esc)"
            onClick={() => player.select(null)}
          >
            <Repeat size={13} />
            {clock(selection[0] * score.seconds)} – {clock(selection[1] * score.seconds)}
            <X size={13} />
          </button>
        ) : (
          <span>
            {tab === 'tempo' ? (
              <>
                <i />
                原始速度
                <i />
                目标速度
              </>
            ) : score.sampled ? (
              '音符采样 · 超过 5 万音符，暂停试听'
            ) : (
              player.failure || '合成试听 · 空格播放 / 暂停'
            )}
          </span>
        )}
        <span>
          {selection
            ? '仅循环试听，导出完整时长'
            : current.mode === 'regrid'
              ? '导出时重算拍点，保持播放时长'
              : tab === 'tempo'
                ? 'BPM'
                : original
                  ? '正在预览原曲'
                  : score.sampled
                    ? '点击时间轴定位'
                    : '点击定位 · 拖选循环'}
        </span>
      </div>
      <div className="player">
        <button
          className="play"
          disabled={player.disabled}
          aria-label={playing ? '暂停' : '播放'}
          title="空格键"
          onClick={player.toggle}
        >
          {playing ? (
            <Pause size={17} fill="currentColor" />
          ) : (
            <Play size={17} fill="currentColor" />
          )}
        </button>
        <button
          className="icon"
          title={player.region ? '回到选区起点 (Home)' : '停止并回到开头 (Home)'}
          aria-label="回到开头"
          onClick={player.stop}
        >
          <SkipBack size={17} />
        </button>
        <button
          className="icon"
          title="循环播放"
          aria-pressed={player.loop}
          onClick={player.toggleLoop}
          disabled={player.disabled || score.seconds < 0.05}
        >
          <Repeat size={16} />
        </button>
        <span>{clock(position * score.seconds)}</span>
        <input
          type="range"
          min="0"
          max="1"
          step=".001"
          value={position}
          style={fill(position, 1)}
          aria-label="播放位置"
          onChange={(e) => seek(+e.target.value)}
        />
        <span>{clock(score.seconds)}</span>
        <button className="icon" aria-label="试听静音" onClick={player.mute}>
          {player.volume ? <Volume2 size={17} /> : <VolumeX size={17} />}
        </button>
        <input
          type="range"
          aria-label="试听音量"
          value={player.volume}
          style={fill(player.volume)}
          onChange={(e) => player.setVolume(+e.target.value)}
        />
      </div>
    </section>
  );
}
