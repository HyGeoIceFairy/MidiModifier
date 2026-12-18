import { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowDownToLine, X } from 'lucide-react';
import type { DrumSelection, MidiInfo } from './types';

type Track = MidiInfo['tracks'][number];

function defaultSelection(track: Track): DrumSelection {
  const drumChannel = track.noteChannels.find(({ channel }) => channel === 10)?.channel;
  const onlyChannel = track.noteChannels.length === 1 ? track.noteChannels[0].channel : null;
  return {
    trackIndex: track.index,
    channel: drumChannel ?? onlyChannel,
  };
}

export default function DrumSplitDialog({
  tracks,
  open,
  onClose,
  onExport,
}: {
  tracks: Track[];
  open: boolean;
  onClose: () => void;
  onExport: (selection: DrumSelection) => void;
}) {
  const eligible = useMemo(() => tracks.filter((track) => track.notePitchCount > 1), [tracks]);
  const [selection, setSelection] = useState<DrumSelection | null>(() => {
    const suggested =
      eligible.find((track) =>
        track.noteChannels.some(({ channel, pitchCount }) => channel === 10 && pitchCount > 1),
      ) ?? eligible[0];
    return suggested ? defaultSelection(suggested) : null;
  });
  const track = selection ? tracks[selection.trackIndex] : null;
  const pitchCount =
    selection?.channel === null
      ? (track?.notePitchCount ?? 0)
      : (track?.noteChannels.find(({ channel }) => channel === selection?.channel)?.pitchCount ??
        0);
  const dialog = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    if (open) dialog.current?.showModal();
    else dialog.current?.close();
  }, [open]);

  return (
    <dialog
      ref={dialog}
      className="guide-modal drum-dialog"
      aria-labelledby="drum-dialog-title"
      onClose={onClose}
      onClick={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      {open && (
        <div className="drum-dialog-content">
          <button className="guide-close icon-button" aria-label="关闭拆分鼓轨" onClick={onClose}>
            <X size={19} />
          </button>
          <h2 id="drum-dialog-title">拆分鼓轨</h2>
          {track && selection ? (
            <>
              <label>
                鼓组所在轨道
                <select
                  value={selection.trackIndex}
                  onChange={(event) =>
                    setSelection(defaultSelection(tracks[Number(event.target.value)]))
                  }
                >
                  {eligible.map((option) => (
                    <option key={option.index} value={option.index}>
                      第 {option.index + 1} 轨{option.name ? ` · ${option.name}` : ''}
                    </option>
                  ))}
                </select>
              </label>
              {track.noteChannels.length > 1 && (
                <label>
                  要拆分的通道
                  <select
                    value={selection.channel ?? 'all'}
                    onChange={(event) =>
                      setSelection({
                        ...selection,
                        channel: event.target.value === 'all' ? null : Number(event.target.value),
                      })
                    }
                  >
                    {track.noteChannels.map(({ channel }) => (
                      <option key={channel} value={channel}>
                        通道 {channel}
                        {channel === 10 ? ' · 标准鼓组' : ''}
                      </option>
                    ))}
                    <option value="all">全部音符通道</option>
                  </select>
                </label>
              )}
              <p aria-live="polite">
                {pitchCount > 1
                  ? `按音高生成 ${pitchCount} 条轨道。单独导出源文件，忽略工作台的编辑和静音设置。`
                  : '所选通道只有一种音高，请选择其他通道或轨道。'}
              </p>
            </>
          ) : (
            <p>当前文件没有包含两种或更多音高的轨道。</p>
          )}
          <button
            className="button primary"
            disabled={!selection || pitchCount < 2}
            onClick={() => selection && onExport(selection)}
          >
            <ArrowDownToLine size={16} />
            导出拆分后的 MIDI
          </button>
        </div>
      )}
    </dialog>
  );
}
