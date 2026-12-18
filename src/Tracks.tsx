import { useMemo, useState } from 'react';
import { Drum, Layers3, Music2, Piano, Volume2, VolumeX } from 'lucide-react';
import type { Changes, MidiInfo } from './types';
import { colorOf, type Edit, plan } from './music';

export default function Tracks({
  info,
  changes,
  update,
  split,
}: {
  info: MidiInfo;
  changes: Changes;
  update: Edit;
  split: () => void;
}) {
  const { muted, solo } = changes;
  const [filter, setFilter] = useState('');
  const [count, setCount] = useState(100);
  const inactive = plan(info, changes).muted;
  const rows = useMemo(() => {
    const bins = new Map<number, Uint32Array>();
    for (const note of info.notes) {
      if (!bins.has(note.track)) bins.set(note.track, new Uint32Array(64));
      bins.get(note.track)![Math.min(63, Math.floor((note.tick * 64) / (info.endTick || 1)))] +=
        note.velocity;
    }
    return info.tracks
      .filter((track) => track.notes)
      .map((t) => {
        const data = bins.get(t.index);
        const max = data ? Math.max(1, ...data) : 1;
        return {
          t,
          path: data
            ? Array.from(data, (v, i) =>
                v ? 'M' + (i * 4 + 1) + ' 24v-' + (v / max) * 22 : '',
              ).join(' ')
            : '',
        };
      });
  }, [info]);
  const search = filter.trim().toLowerCase();
  const matches = search
    ? rows.filter(
        ({ t }) =>
          t.name.toLowerCase().includes(search) ||
          String(t.index + 1) === search ||
          t.channels.some((n) => 'ch ' + n === search),
      )
    : rows;
  return (
    <section className="panel tracks">
      <div className="section-head">
        <h2>
          <Layers3 size={17} />
          音符轨道 <b>{rows.length}</b>
        </h2>
        {rows.length > 4 && (
          <input
            type="search"
            placeholder="搜索轨名或轨号"
            aria-label="搜索轨道"
            value={filter}
            onChange={(e) => {
              setFilter(e.target.value);
              setCount(100);
            }}
          />
        )}
        {inactive.size > 0 || solo !== null ? (
          <button className="text" onClick={() => update({ muted: [], solo: null })}>
            恢复全部
          </button>
        ) : null}
        <button className="secondary split" onClick={split}>
          <Drum size={15} />
          拆分鼓轨
        </button>
      </div>
      <div className="track-scroll">
        {matches.slice(0, count).map(({ t, path }) => {
          const name = t.name || '轨道 ' + (t.index + 1);
          const Icon = t.channels.includes(10) ? Drum : t === rows[0].t ? Piano : Music2;
          const silent = inactive.has(t.index);
          return (
            <div
              className={'track' + (silent ? ' silent' : '')}
              key={t.index}
              style={{ '--tint': colorOf(t.index) } as React.CSSProperties}
            >
              <span className="num">{String(t.index + 1).padStart(2, '0')}</span>
              <span className="instrument">
                <Icon size={17} />
              </span>
              <div className="channel">
                <strong title={name}>{name}</strong>
                <small>CH {t.channels.join(' · ')}</small>
              </div>
              <svg aria-hidden="true" viewBox="0 0 256 26" preserveAspectRatio="none">
                <path d={path} stroke="currentColor" strokeWidth="2.8" />
              </svg>
              <span>{t.notes.toLocaleString()} 音符</span>
              <button
                className="icon"
                title="静音该轨，导出时移除该轨音符"
                aria-label={'静音 ' + name}
                aria-pressed={muted.includes(t.index)}
                onClick={() => {
                  const mute = solo === null ? !muted.includes(t.index) : solo === t.index;
                  const others = muted.filter((v) => v !== t.index);
                  update({ muted: mute ? [...others, t.index] : others, solo: null });
                }}
              >
                {silent ? <VolumeX size={16} /> : <Volume2 size={16} />}
              </button>
              <button
                className="icon solo"
                title="独听并仅导出该轨音符"
                aria-label={'独听 ' + name}
                aria-pressed={solo === t.index}
                onClick={() => update({ solo: solo === t.index ? null : t.index })}
              >
                S
              </button>
            </div>
          );
        })}
        {!rows.length && <p>这个文件只有事件数据，可以调整速度并导出。</p>}
        {!!rows.length && !matches.length && <p>没有匹配的轨道。</p>}
        {matches.length > count && (
          <button className="text more" onClick={() => setCount(count + 100)}>
            显示更多轨道
          </button>
        )}
      </div>
      <small>静音和独听同时影响试听与导出，保留轨道的其他事件。</small>
    </section>
  );
}
