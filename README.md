# MidiModifier

把 XM 模块转成多轨 MIDI，或者给已有的 MIDI 调速、移调、改力度和拆分鼓轨。用钢琴卷帘图框选一小节，循环试听修改前后的效果。全程在本机处理。

**[下载 Windows x64 便携版](https://github.com/HyGeoIceFairy/MidiModifier/releases/download/v2.1.1/MidiModifier-2.1.1-Windows.exe)**　·　[最新版本与校验值](https://github.com/HyGeoIceFairy/MidiModifier/releases/latest)　·　[English guide](docs/English.md)　·　[MIT](LICENSE)

双击下载的 `.exe` 即可启动，无需安装 Node.js。首启会解压运行环境。此版本未签名，可在发布页核对 SHA-256。

![用 MidiModifier 试听 Glass Harbor 的一段旋律](docs/portable-preview.png)

## 先试一次 XM 转换

1. 在[首页](docs/preview.png)点击「XM 示例」，打开内置的 [Glass Harbor.xm](assets/Glass%20Harbor.xm)。也可以直接拖入自己的文件。
2. 按空格试听，拖选音符区域反复听一段，按 Esc 取消选区。鼠标移到音符上可查看音名、轨号、力度和时长。
3. 保持「原速」并点击「导出 MIDI」。示例会导出 5 条音符轨和 1 条指挥轨，保留 3 次变速。**循环选区仅影响试听，静音和独听会影响导出。**

XM 的采样和包络无法完整写入 MIDI。建议在宿主软件里给各轨重新选择乐器。

## 打开和导出

1. 拖入一个 `.mid`、`.midi` 或 `.xm` 文件，也可以按 **Ctrl + O**。首页提供 MIDI 和 XM 示例。
2. 新文件默认保留原速。打开 XM 后直接点「导出 MIDI」，就能得到多轨 `.mid` 文件。
3. 编辑时用「原曲 / 修改后」对比试听，点击时间轴定位。**空格**播放或暂停，**Home** 回到开头。合成试听只用来核对旋律、节奏和力度，音量和循环开关只影响试听。
4. 用 **Ctrl + Z** 撤销、**Ctrl + Y** 重做。按 **Ctrl + Shift + S** 另存 MIDI。应用会阻止覆盖源文件。请在返回首页、更换文件或退出前导出需要的结果。

## 速度和拍点

| 模式 | 适用情况 |
| --- | --- |
| 原速 | 直接转换 XM，或只改音高、力度和轨道。原有速度事件保持不变。 |
| 固定 | 将全曲统一为目标 BPM，原有变速消失。 |
| 比例 | 按起始 BPM 的比例缩放变速。例如 120 → 100 → 120 调到 150 后变为 150 → 125 → 150。 |
| 校正 | 修正标错的 BPM。按实际时间重新换算所有拍点，播放时长基本不变。 |

输入 4–999 BPM，可保留两位小数。↑ / ↓ 微调 1，配合 Shift 调整 10。还可以选择常用 BPM、点击倍率或跟随节奏连续按「点击测速」。从原速直接改数值会启用上次选用的变速模式，首次使用为固定模式。请核对选中项。

如果原文件写着 120 BPM，实际节拍是 182 BPM，且播放已和原曲同步，请打开未经变速的文件，选择「校正」，输入 182。导入 FL Studio 钢琴窗后，手动将工程 BPM 设为 182。

## 音符和轨道

- 移调范围为上下 24 个半音。默认跳过第 10 通道，防止改变标准鼓组的鼓件。音高超出 0–127 时会阻止导出，请减小移调幅度。
- 力度可调为原值的 1%–200%，起音力度限制在 1–127，释放力度保持原值。
- **扬声器**静音一轨，**S** 独听一轨。两者都影响常规导出，静音轨的音符和复音触后会被移除，保留轨道名称、控制器和时长。点「恢复全部」可取消筛选。超过四条音符轨时，可搜索轨名、轨号或输入 `CH 10`。
- 「拆分鼓轨」单独导出基于源文件的多轨 MIDI，忽略其他编辑参数。可选第 10 通道、其他通道或全轨，同音高的音符归入同一轨。至少需要两种音高。
- 主题、上次变速模式和最近五个文件的路径保存在本机。可在首页逐条移除或清空记录，不会删除文件。

## 支持范围

支持标准 PPQ MIDI Format 0 / 1 与 FastTracker II XM 1.04。单文件上限 64 MB，MIDI 上限 200 万个事件。超过 5 万个音符时提供抽样图，关闭试听，导出仍处理全部事件。试听使用简易合成音，最多同时播放 80 个音，不模拟踏板、弯音或原乐器。

XM 转换保留主要音符、起音力度、声像、速度及常见播放顺序命令。每个发声通道生成一条音符轨，另有一条指挥轨。采样音色、包络、微调、滑音和颤音等细节无法完整还原。乐器按英文名称近似匹配，无法识别时默认钢琴。建议导入宿主软件后重新选音色并检查鼓组。

## 格式与精度

- 读取 XM 1.04 的顺序表、压缩和非压缩模式、乐器键位映射及采样头。按每四分音符 24 个 tracker tick、480 PPQ 生成 SMF 1。音符 49（C-4）对应 MIDI 60，再应用采样相对音高。
- 识别 Fxx 速度与每行 tick 数、Bxx 顺序跳转、Dxx 换段、E6x 有限循环、EEx 行延长、EDx 音符延迟、ECx 切音、Kxx 释放、Cxx 音量、Gxx 全局音量、8xx 声像及部分音量列指令。遇到向后跳转时输出首轮，F00 按本行后结束处理。最多展开 262,144 行。
- XM 通道跳过 MIDI 第 10 通道，每 15 个旋律通道使用一个 MIDI 端口。多端口文件需宿主软件支持。音长按下次触发、放键、切音或曲终估算。仅提取乐谱，不渲染 PCM。
- MIDI 的固定和比例模式在未修改其他参数时只改速度数据。缺少起始速度按照 120 BPM 分析，变速时补写零时刻标记。多轨同时刻有冲突速度时按轨道和事件顺序取最后一项。
- 从 2.1.1 起，若写入软件在标记等元事件后沿用上一条通道消息的状态，导入时会提示并在内存中补全省略的状态字节。另存会写入补全后的数据并更新轨道长度。不会跨轨道、SysEx 或转义事件推断状态。
- 校正模式按完整速度图换算每个绝对位置，再四舍五入至最近的 Tick。短音可能被舍入到同一 Tick。MIDI 速度为整数微秒，预计和实际时长可有小幅差异。时长含尾部留白。
- 解析与转换在独立工作线程中执行。输出经重新解析后在目标目录先写临时文件并刷新，再原子替换。文件头扩展及未知区块保留。完整末轨之后的重复尾部会提示并省略。Format 2、SMPTE、RIFF/RMID 和 MIDI 2.0 Clip 暂不支持。

## 开发与验证

建议使用 Node.js 24 与 npm。首次安装和打包可能需要下载依赖和 Electron 构建工具。

```powershell
npm ci
npm run dev
```

在项目根目录执行以下命令。界面测试会单独启动应用，使用临时用户目录及程序生成的 MIDI 和 XM 文件。

```powershell
npm test
npm run build
npm run test:ui
npm run package
npm run test:portable
```

`npm start` 启动构建好的应用。`node scripts/make-xm-demo.cjs` 可重新生成内置 XM 示例。若需对解包版本跑完整界面测试，在打包后执行以下命令。

```powershell
$env:MIDIMODIFIER_TEST_EXECUTABLE = "$PWD\release\win-unpacked\MidiModifier.exe"
npm run test:ui
Remove-Item Env:MIDIMODIFIER_TEST_EXECUTABLE
```

| 路径 | 职责 |
| --- | --- |
| `electron/midi.cjs` | MIDI 解析、变速、校正和鼓轨拆分 |
| `electron/xm.cjs` | XM 读取、播放顺序展开、SMF 写入 |
| `electron/edits.cjs` | 试听时间、移调、力度和静音 |
| `electron/main.cjs`、`preload.cjs`、`worker.cjs`、`files.cjs` | 桌面窗口、受限 IPC、后台转换和安全保存 |
| `src` | 工作台、预览、试听和编辑历史 |
| `tests`、`scripts` | 格式测试、真实窗口测试与便携包检查 |

格式实现参考 [XM 文件结构](https://www.fileformat.info/format/xm/corion.htm)、[OpenMPT 经典速度模型](https://wiki.openmpt.org/Manual:_Song_Properties)、[XM 效果命令](https://wiki.openmpt.org/Manual:_Effect_Reference) 与 [Standard MIDI Files](https://midi.org/standard-midi-files-specification)。

欢迎[反馈问题](https://github.com/HyGeoIceFairy/MidiModifier/issues)。请附上应用版本、操作步骤和预期结果。只分享有权公开的示例文件，截图前请遮挡本地路径等个人信息。

项目代码和自制示例使用 MIT 许可证。第三方依赖遵循各自许可证。
