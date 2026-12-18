import {
  ArrowUpRight,
  AudioLines,
  Drum,
  FileMusic,
  FolderOpen,
  History,
  Music2,
  Piano,
  Timer,
  X,
} from 'lucide-react';

export type StartAction = 'open' | 'demo' | 'xm-demo' | 'xm' | 'notes' | 'tempo' | 'split' | 'path';
export type Recent = { name: string; path: string };
export type Load = (kind: StartAction, path?: string) => void;

function Synth() {
  return (
    <svg className="synth" viewBox="0 0 520 330" aria-hidden="true">
      <defs>
        <linearGradient id="body" x2=".8" y2="1">
          <stop stopColor="#47475f" />
          <stop offset="1" stopColor="#242632" />
        </linearGradient>
        <linearGradient id="white" x2="0" y2="1">
          <stop stopColor="#bfc6d9" />
          <stop offset="1" stopColor="#f2f7ff" />
        </linearGradient>
        <linearGradient id="side">
          <stop stopColor="#181c28" />
          <stop offset="1" stopColor="#10121b" />
        </linearGradient>
        <radialGradient id="glow">
          <stop stopColor="#68ecc7" stopOpacity=".19" />
          <stop offset="1" stopColor="#68ecc7" stopOpacity="0" />
        </radialGradient>
      </defs>
      <ellipse cx="260" cy="170" rx="255" ry="155" fill="url(#glow)" />
      <g transform="matrix(.92 -.24 .58 .78 31 141)">
        {[...Array(12)].map((_, i) => (
          <path
            key={i}
            d={`M-155 ${45 + i * 8} Q -48 ${-22 + i * 13} 28 ${62 + i * 5} T 350 ${67 + i * 8} T 590 ${18 + i * 14}`}
            stroke="#68edcb"
            strokeWidth=".9"
            fill="none"
            opacity=".27"
          />
        ))}
        {[...Array(9)].map((_, i) => (
          <rect
            key={i}
            x="0"
            y={24 - i * 2.7}
            width="374"
            height="184"
            rx="17"
            fill="url(#side)"
            stroke="#343647"
            strokeWidth=".4"
          />
        ))}
        <rect width="374" height="184" rx="17" fill="url(#body)" stroke="#75788d" strokeWidth="2" />
        <rect x="14" y="74" width="346" height="101" rx="6" fill="#101218" />
        {Array.from({ length: 15 }, (_, i) => (
          <g key={i} transform={`translate(${17 + i * 22.7} 76)`}>
            <rect width="21.4" height="96" rx="3" fill="#878ca2" />
            <rect
              width="21.4"
              height="90"
              rx="3"
              fill={[2, 5, 9].includes(i) ? '#73f1c9' : i === 12 ? '#c4adff' : 'url(#white)'}
            />
          </g>
        ))}
        {[1, 2, 4, 5, 6, 8, 9, 11, 12, 13].map((i) => (
          <g key={i} transform={`translate(${10.5 + i * 22.7} 75)`}>
            <rect width="13" height="61" rx="2" fill="#10111b" />
            <rect width="13" height="54" rx="2" fill="#2a2c3b" stroke="#10121b" />
            <path d="M2 52H11" stroke="#53586b" />
          </g>
        ))}
        <rect x="17" y="13" width="108" height="48" rx="6" fill="#101620" stroke="#5d626f" />
        <g stroke="#5df1be" strokeLinecap="round" strokeWidth="2.6">
          {[4, 7, 15, 7, 5, 10, 22, 32, 15, 9, 6, 12, 24, 16, 5, 6, 10, 14, 6, 4].map((h, i) => (
            <line key={i} x1={26 + i * 4.7} x2={26 + i * 4.7} y1={37 - h / 2} y2={37 + h / 2} />
          ))}
        </g>
        {Array.from({ length: 4 }, (_, i) => (
          <g key={i} transform={`translate(${150 + i * 33} 31)`}>
            <circle cy="4" r="13" fill="#11141e" />
            <circle r="12" fill="#333645" stroke="#8c90a3" />
            <path
              d="M0 -11V-6"
              stroke="#fff"
              strokeWidth="2"
              transform={`rotate(${-40 + i * 31})`}
            />
            <rect
              x="-7"
              y="21"
              width="14"
              height="3"
              rx="1.5"
              fill={i % 2 ? '#c3a7ff' : '#78ecc8'}
            />
          </g>
        ))}
        {Array.from({ length: 8 }, (_, i) => (
          <g key={i} transform={`translate(${271 + (i % 4) * 23} ${14 + Math.floor(i / 4) * 25})`}>
            <rect y="3" width="19" height="19" rx="4" fill="#12141c" />
            <rect
              width="19"
              height="19"
              rx="4"
              fill={
                [
                  '#9c8ce2',
                  '#5b5f75',
                  '#777e97',
                  '#70ebc6',
                  '#70ebc6',
                  '#5b5f75',
                  '#c4aafa',
                  '#63677e',
                ][i]
              }
            />
          </g>
        ))}
        <rect x="16" y="192" width="28" height="4" rx="2" fill="#6af2c2" />
        {[
          [72, -32, 45],
          [110, -53, 34],
          [163, -66, 54],
          [250, 216, 38],
          [301, 232, 43],
          [355, 217, 26],
        ].map(([x, y, w], i) => (
          <rect
            key={i}
            x={x}
            y={y}
            width={w}
            height="8"
            rx="3"
            fill={i % 2 ? '#ab94e8' : '#65e5c2'}
          />
        ))}
      </g>
    </svg>
  );
}

const tools = [
  ['xm', 'XM 转 MIDI', '按通道生成多轨乐谱', AudioLines],
  ['tempo', '速度与拍点', '变速或校正错误 BPM', Timer],
  ['notes', '移调与力度', '调整音高，保护鼓组', Piano],
  ['split', '拆分鼓轨', '按鼓件音高独立分轨', Drum],
] as const;

export default function Start({
  load,
  recent,
  remove,
}: {
  load: Load;
  recent: Recent[];
  remove: (path?: string) => void;
}) {
  return (
    <main className="start">
      <div className="welcome">
        <section className="splash">
          <Synth />
          <div className="splash-body">
            <div className="overline">
              <AudioLines size={18} /> MIDI WORKSPACE
            </div>
            <h1>把 MIDI 或 XM 拖到这里</h1>
            <p>编辑 MIDI 乐谱，或将 XM 模块转换为多轨 MIDI。</p>
            <div className="start-actions">
              <button className="primary" onClick={() => load('open')}>
                <FolderOpen size={18} />
                选择文件<kbd>Ctrl O</kbd>
              </button>
              <button
                className="secondary"
                aria-label="试用示例旋律"
                title="试用 MIDI 示例"
                onClick={() => load('demo')}
              >
                <Music2 size={17} />
                MIDI 示例
              </button>
              <button
                className="secondary"
                onClick={() => load('xm-demo')}
                title="试用 Glass Harbor.xm"
              >
                <AudioLines size={17} />
                XM 示例
              </button>
            </div>
            <small>.mid &nbsp; / &nbsp; .midi &nbsp; / &nbsp; .xm &nbsp; · &nbsp; 最大 64 MB</small>
          </div>
        </section>
        <div className="row-title">
          <h2>快捷工具</h2>
        </div>
        <div className="tools">
          {tools.map(([action, title, desc, Icon]) => (
            <button key={action} onClick={() => load(action)}>
              <span>
                <Icon size={22} />
              </span>
              <ArrowUpRight size={17} />
              <strong>{title}</strong>
              <small>{desc}</small>
            </button>
          ))}
        </div>
        {recent.length > 0 && (
          <section className="recent">
            <div className="row-title">
              <h2>
                <History size={17} />
                最近打开
              </h2>
              <button className="text" onClick={() => remove()}>
                清空记录
              </button>
            </div>
            {recent.map((entry) => (
              <div key={entry.path}>
                <button onClick={() => load('path', entry.path)} title={entry.path}>
                  <FileMusic size={17} />
                  <strong>{entry.name}</strong>
                  <small>{entry.path}</small>
                </button>
                <button
                  className="icon"
                  aria-label={'移除记录 ' + entry.name}
                  onClick={() => remove(entry.path)}
                >
                  <X size={15} />
                </button>
              </div>
            ))}
          </section>
        )}
      </div>
    </main>
  );
}
