import { useEffect, useRef, useState } from 'react';
import {
  ArrowLeft,
  Check,
  ChevronDown,
  CircleHelp,
  CircleAlert,
  FileMusic,
  FolderOpen,
  LoaderCircle,
  Maximize2,
  Minus,
  Moon,
  ShieldCheck,
  Sun,
  Upload,
  X,
} from 'lucide-react';
import Start, { type StartAction, type Recent, type Load } from './Start';
import Timeline from './Timeline';
import Tracks from './Tracks';
import Inspector from './Inspector';
import DrumSplitDialog from './DrumSplitDialog';
import type { MidiFile, ExportOptions, ExportResult, DrumSelection } from './types';
import { clock, formatBpm, plan, sizeOf, useEdits } from './music';
import icon from '../assets/icon.svg';
import { version } from '../package.json';

const api = window.midi;

function Titlebar({
  light,
  toggle,
  guide,
}: {
  light: boolean;
  toggle: () => void;
  guide: () => void;
}) {
  return (
    <header>
      <div className="brand">
        <img src={icon} alt="" />
        MidiModifier<small>v{version}</small>
      </div>
      <div className="local">
        <ShieldCheck size={15} />
        本地处理
      </div>
      <button className="icon" title={light ? '切换深色主题' : '切换浅色主题'} onClick={toggle}>
        {light ? <Moon size={17} /> : <Sun size={17} />}
      </button>
      <button className="icon" title="使用指南" aria-label="使用指南" onClick={guide}>
        <CircleHelp size={17} />
      </button>
      <span className="separator" />
      <button aria-label="最小化" onClick={() => api?.minimize()}>
        <Minus size={15} />
      </button>
      <button aria-label="最大化或还原" onClick={() => api?.maximize()}>
        <Maximize2 size={13} />
      </button>
      <button className="close" aria-label="关闭窗口" onClick={() => api?.close()}>
        <X size={16} />
      </button>
    </header>
  );
}

function Guide({ close }: { close: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    ref.current?.showModal();
  }, []);
  return (
    <dialog
      className="guide-modal"
      ref={ref}
      aria-label="使用指南"
      onClose={close}
      onClick={(e) => {
        if (e.target === e.currentTarget) close();
      }}
    >
      <div>
        <button className="guide-close icon" aria-label="关闭使用指南" onClick={close}>
          <X size={18} />
        </button>
        <h2>使用指南</h2>
        <h3>导入与转换</h3>
        <p>
          按 Ctrl + O 或直接拖入 MIDI（SMF 0 / 1，PPQ）或 XM 1.04 文件。单文件上限 64 MB、200 万个
          MIDI 事件。XM 自动转为多轨 MIDI，保留主要音符和速度，音色与效果有差异。
        </p>
        <h3>速度与音符</h3>
        <p>
          默认保留原速度。输入 4–999 BPM，支持两位小数，用 ↑ / ↓ 微调，按住 Shift 可一次调
          10。固定模式统一速度，比例模式保留相对变速。校正模式会按播放时间重新计算拍点。导入 FL
          Studio 后请手动设置工程 BPM。
        </p>
        <p>
          移调支持上下两个八度，默认跳过第 10
          通道。力度调整应用于所有发声音符。静音和独听会改变导出的音符范围，拆分鼓轨单独使用原始乐谱。
        </p>
        <h3>试听与导出</h3>
        <p>
          空格播放或暂停，Home 回到开头。悬停查看音符，拖选时间轴可循环试听片段，Esc
          清除选区。选区仅用于试听。合成试听忽略原始音色与控制器。Ctrl + Z 撤销，Ctrl + Y 重做，Ctrl
          + Shift + S 另存 MIDI。所有编辑在内存中完成，打开新文件会重置参数。
        </p>
        <button className="primary" onClick={close}>
          知道了
        </button>
      </div>
    </dialog>
  );
}

function Editor({
  file,
  action,
  light,
  locked,
  splitOpen,
  setSplit,
  home,
  load,
  save,
}: {
  file: MidiFile;
  action: StartAction;
  light: boolean;
  locked: boolean;
  splitOpen: boolean;
  setSplit: (v: boolean) => void;
  home: () => void;
  load: Load;
  save: (opts: ExportOptions) => void;
}) {
  const info = file.info;
  const edits = useEdits(info);
  const [details, show] = useState(false);
  const { changes, move } = edits;
  const { error, bpm, muted } = plan(info, changes);
  const { mode, transpose, velocity, protectDrums } = changes;
  const submit = (split?: DrumSelection) => {
    if (locked || (!split && error)) return;
    setSplit(false);
    save(
      split
        ? { id: file.id, mode: 'split', ...split }
        : { id: file.id, mode, bpm, transpose, velocity, protectDrums, muted: [...muted] },
    );
  };
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (locked || splitOpen) return;
      if (e.key === 'Escape') show(false);
      if (!e.ctrlKey && !e.metaKey) return;
      const key = e.key.toLowerCase();
      if (key === 's' && e.shiftKey) {
        e.preventDefault();
        submit();
      }
      if (key === 'z' || key === 'y') {
        e.preventDefault();
        move(key === 'y' || e.shiftKey ? 1 : -1);
      }
    };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  });
  return (
    <main className="editor">
      <div className="summary">
        <button
          className="icon"
          aria-label="返回首页"
          title="返回首页并关闭当前文件"
          onClick={home}
        >
          <ArrowLeft size={19} />
        </button>
        <div className="filename">
          <div>
            <h1 title={file.path || file.name}>{file.name}</h1>
            <b>{info.xm ? 'XM → MIDI' : !file.path ? '示例' : 'SMF ' + info.format}</b>
          </div>
          <div>
            <span>{formatBpm(info.initialBpm)} BPM</span>
            <span>
              {info.timeSignature.numerator}/{info.timeSignature.denominator} 拍
            </span>
            <span>{clock(info.seconds)}</span>
            <span>{info.totalNotes.toLocaleString()} 个音符</span>
            <span>{info.ppq} PPQ</span>
          </div>
        </div>
        <button
          className="text"
          aria-expanded={details}
          aria-label="文件详情"
          onClick={() => show(!details)}
        >
          文件详情
          <ChevronDown size={15} />
        </button>
        <button className="secondary" aria-label="更换 MIDI 文件" onClick={() => load('open')}>
          <FolderOpen size={16} />
          打开文件<kbd>Ctrl O</kbd>
        </button>
        {details && (
          <>
            <div className="dismiss" onClick={() => show(false)} />
            <div className="details panel">
              <h3>
                <FileMusic size={16} />
                源文件详情
              </h3>
              <p>
                {file.path || '内置示例'} · {sizeOf(file.size)}
              </p>
              {info.xm && (
                <p>
                  {info.xm.title} · {info.xm.channels} 通道 · {info.xm.patterns} 模式 ·{' '}
                  {info.xm.instruments} 乐器
                </p>
              )}
              <p>
                {info.tracks.length} 轨 · {info.totalEvents.toLocaleString()} 事件 ·{' '}
                {info.tempoChanges} 次变速 · {formatBpm(info.minBpm)}–{formatBpm(info.maxBpm)} BPM
              </p>
              {info.tracks.map((t) => (
                <div key={t.index}>
                  #{t.index + 1}　{t.name || '未命名'} <small>{t.events} 事件</small>
                </div>
              ))}
            </div>
          </>
        )}
      </div>
      {info.warnings.length > 0 && (
        <details className="warning">
          <summary>
            <CircleAlert size={15} />
            {info.warnings[0]}
            {info.warnings.length > 1 ? '　查看全部 (' + info.warnings.length + ')' : ''}
            <ChevronDown size={14} />
          </summary>
          {info.warnings.slice(1).map((w) => (
            <p key={w}>{w}</p>
          ))}
          {info.xm && (
            <p>
              {info.xm.channels} 个 XM 通道 · {info.xm.patterns} 个模式 · {info.xm.instruments}{' '}
              件乐器。每个发声通道生成一条 MIDI 音符轨。
            </p>
          )}
        </details>
      )}
      <div className="grid">
        <div className="left">
          <Timeline
            info={info}
            changes={changes}
            blocked={!!error}
            light={light}
            modal={locked || splitOpen}
          />
          <Tracks
            info={info}
            changes={changes}
            update={edits.update}
            split={() => setSplit(true)}
          />
        </div>
        <Inspector info={info} edits={edits} locked={locked} save={() => submit()} focus={action} />
      </div>
      <DrumSplitDialog
        tracks={info.tracks}
        open={splitOpen}
        onClose={() => setSplit(false)}
        onExport={submit}
      />
    </main>
  );
}

function initialRecent(): Recent[] {
  try {
    const data = JSON.parse(localStorage.getItem('recent') || '[]');
    return Array.isArray(data)
      ? data.filter((r) => typeof r?.name === 'string' && typeof r.path === 'string').slice(0, 5)
      : [];
  } catch {
    return [];
  }
}

export default function App() {
  const [file, setFile] = useState<MidiFile | null>(null);
  const [action, setAction] = useState<StartAction>('open');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState('');
  const [guide, setGuide] = useState(false);
  const [split, setSplit] = useState(false);
  const [saved, setSaved] = useState<ExportResult | null>(null);
  const [light, setLight] = useState(() => localStorage.getItem('theme') === 'light');
  const [recent, setRecent] = useState(initialRecent);
  const [drag, setDrag] = useState(false);
  const depth = useRef(0);
  const running = useRef(false);
  const locked = !!busy || guide;
  function remember(list: Recent[]) {
    setRecent(list);
    localStorage.setItem('recent', JSON.stringify(list));
  }
  async function operate(label: string, fn: () => Promise<void>) {
    if (running.current) return;
    if (!api) {
      setError('请在 MidiModifier 桌面应用中使用本地文件。');
      return;
    }
    running.current = true;
    setBusy(label);
    setError('');
    setSaved(null);
    try {
      await fn();
    } catch (e) {
      setError(e instanceof Error ? e.message : '处理文件时发生错误。');
    } finally {
      setBusy('');
      running.current = false;
    }
  }
  const load: Load = (kind, path) =>
    void operate('正在读取乐谱…', async () => {
      const result = await (kind === 'demo'
        ? api!.demo()
        : kind === 'xm-demo'
          ? api!.demo(true)
          : kind === 'path'
            ? api!.loadPath(path!)
            : api!.open(kind === 'xm'));
      if (!result.ok) throw new Error(result.error);
      const item = result.data;
      if (!item) return;
      setFile(item);
      setAction(kind);
      setSplit(kind === 'split');
      if (item.path)
        remember(
          [
            { name: item.name, path: item.path },
            ...recent.filter((r) => r.path !== item.path),
          ].slice(0, 5),
        );
    });
  function save(options: ExportOptions) {
    void operate('正在导出 MIDI…', async () => {
      const result = await api!.export(options);
      if (!result.ok) throw new Error(result.error);
      setSaved(result.data);
    });
  }
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'o') {
        e.preventDefault();
        if (!locked && !split) load('open');
      }
      if (e.key === 'Escape' && !guide && !split) {
        setSaved(null);
        setError('');
      }
    };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  });
  const allow = !locked && !split;
  useEffect(() => {
    if (!saved) return;
    const timer = window.setTimeout(() => setSaved(null), 8000);
    return () => window.clearTimeout(timer);
  }, [saved]);
  return (
    <div
      className={'app' + (light ? ' light' : '')}
      onDragOver={(e) => {
        e.preventDefault();
        e.dataTransfer.dropEffect = allow ? 'copy' : 'none';
      }}
      onDragEnter={(e) => {
        if (e.dataTransfer.types.includes('Files')) {
          depth.current++;
          if (allow) setDrag(true);
        }
      }}
      onDragLeave={() => {
        depth.current = Math.max(0, depth.current - 1);
        if (!depth.current) setDrag(false);
      }}
      onDrop={(e) => {
        e.preventDefault();
        depth.current = 0;
        setDrag(false);
        if (!allow) return;
        const files = e.dataTransfer.files;
        if (files.length !== 1) {
          setError('请一次拖入一个 MIDI 或 XM 文件。');
          return;
        }
        const path = api?.pathForFile(files[0]);
        if (path) load('path', path);
        else setError('无法获取文件路径，请通过选择文件导入。');
      }}
    >
      <Titlebar
        light={light}
        toggle={() => {
          localStorage.setItem('theme', light ? 'dark' : 'light');
          setLight(!light);
        }}
        guide={() => setGuide(true)}
      />
      {file ? (
        <Editor
          key={file.id}
          {...{ file, action, light, locked, load, save, setSplit }}
          splitOpen={split}
          home={() => {
            void api?.unload(file.id);
            setFile(null);
            setSaved(null);
            setError('');
          }}
        />
      ) : (
        <Start
          recent={recent}
          load={load}
          remove={(path) => remember(path ? recent.filter((r) => r.path !== path) : [])}
        />
      )}
      {guide && <Guide close={() => setGuide(false)} />}
      {error ? (
        <div className="toast error" role="alert">
          <CircleAlert size={19} />
          <span>{error}</span>
          <button className="icon" aria-label="关闭错误提示" onClick={() => setError('')}>
            <X size={16} />
          </button>
        </div>
      ) : (
        saved && (
          <div className="toast" role="status">
            <Check size={19} />
            <div>
              <strong>
                {saved.splitTracks
                  ? '已保存 ' + saved.splitTracks + ' 条拆分后的鼓轨'
                  : 'MIDI 已保存'}
              </strong>
              <p title={saved.path}>
                {saved.name} · {formatBpm(saved.bpm)} BPM · {clock(saved.seconds)}
              </p>
            </div>
            <button className="secondary" onClick={() => void api?.reveal()}>
              <FolderOpen size={16} />
              打开所在文件夹
            </button>
            <button className="icon" aria-label="关闭导出提示" onClick={() => setSaved(null)}>
              <X size={16} />
            </button>
          </div>
        )
      )}
      {busy && (
        <div className="overlay" role="status">
          <LoaderCircle className="spin" />
          {busy}
        </div>
      )}
      {drag && (
        <div className="overlay drop">
          <Upload size={42} />
          松开以导入 MIDI 或 XM 文件
        </div>
      )}
    </div>
  );
}
