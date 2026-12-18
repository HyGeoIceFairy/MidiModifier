# MidiModifier for Windows

[Download v2.1.1 for Windows x64](https://github.com/HyGeoIceFairy/MidiModifier/releases/download/v2.1.1/MidiModifier-2.1.1-Windows.exe) · [Latest release and SHA-256](https://github.com/HyGeoIceFairy/MidiModifier/releases/latest) · [中文说明](../README.md)

MidiModifier converts FastTracker II modules into multi-track MIDI and edits tempo, pitch, velocity and track selection offline. The app has a Simplified Chinese interface. The portable executable is unsigned and includes its runtime.

![The piano roll with a loop selected](portable-preview.png)

## Try the built-in song

1. Run the executable and click **XM 示例** to open *Glass Harbor*. You can also drag in a file or press **Ctrl + O**.
2. Press **Space** to play or pause. Click to seek, drag to loop a passage and press **Esc** to clear the loop. Hover over a note for its pitch, track, velocity and duration.
3. Click **原曲** to hear the original or **修改后** to hear the edits. Playback uses simple synthesized tones.
4. Leave **原速** selected and click **导出 MIDI** or press **Ctrl + Shift + S**. Choose a new filename. The demo exports five note tracks and a conductor track. Your loop selection never trims the export.

## Controls

| Label | What it does |
| --- | --- |
| 原速 | Keep the complete tempo map. |
| 固定 | Set a single tempo throughout. |
| 比例 | Scale tempo changes relative to the first tempo. |
| 校正 | Set a new BPM and remap events to keep their playback times. |
| 点击测速 | Tap repeatedly to estimate BPM. |
| 移调 | Transpose by up to two octaves in either direction. Channel 10 is protected by default. |
| 音符力度 | Scale note-on velocities from 1% to 200%. |
| 拆分鼓轨 | Make a separate export from the source score, one track per drum pitch. |

The speaker and **S** buttons in the track list affect both preview and normal export. Click **恢复全部** to include all tracks again. The volume slider only affects playback. **Ctrl + Z** undoes changes and **Ctrl + Y** redoes them. Export before leaving the editor. Clear recent paths with **清空记录** on the home screen.

## Limits

- Standard MIDI files in formats 0 and 1 with PPQ timing, and XM 1.04 modules. Up to 64 MB per input and two million MIDI events.
- Starting with 2.1.1, MidiModifier can restore a missing channel status byte after a marker or other meta event. It shows a notice and leaves the source file untouched. Recovery never crosses tracks, SysEx or escape events. Keep **原速** selected and export to a new file to save a compatible copy.
- Scores over 50,000 notes use a sampled display with playback disabled. Export processes the full score.
- XM conversion approximates instrument assignments and note lengths. Samples, envelopes, slides and vibrato may sound different or be omitted. Assign instruments in your DAW after conversion. Large modules may use multiple MIDI ports.

[Report an issue](https://github.com/HyGeoIceFairy/MidiModifier/issues) with the version, steps and expected result. Please remove personal file paths from screenshots.
