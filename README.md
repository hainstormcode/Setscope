# Setscope

Setscope is an app designed to solve the issue of "shoot...which project file was this song again?", by letting you filter by things such as which plugins are in the project, bpm range, number of tracks, and much more (pretty much anything about the file). It also has an entire engine for super quickly seeing an interactive rendering of what the project looks and sounds like, with lightweight synthesis that gives you a demo of any song on your hard drive, loaded in the blink of an eye!

Setscope is an offline explorer, read-only sketch player and project converter for Ableton Live Sets (`.als`), FL Studio projects (`.flp`) and Logic Pro packages (`.logicx`) on macOS and Windows.

## Start here

- **Mac** — Unzip the archive for your processor, then open Setscope.app. The runtime requires macOS 13 or later.
- **Windows x64** — Extract the entire archive and run Setscope.exe in the extracted directory. Keep its resources and DLLs together.
- These development builds have no publisher certificate. macOS builds are ad-hoc signed and are not notarized. Windows is unsigned. Operating systems may block an unverified build.

An empty library opens with a full-window scan prompt. Choose **Scan disks** for mounted, accessible volumes on macOS or accessible drive letters on Windows. **Choose folder** limits the scan to selected folders. **Explore example sets** opens a separate synthesized demo library. Stop keeps projects already indexed. Refresh repeats the last completed disk or folder scan. If you have only used drag and drop, it repeats the last supported drop.

**Drag in projects.** Drop one or more `.als`, `.flp` or `.logicx` projects or folders from Finder or File Explorer onto the welcome screen or library. A file adds just that project and selects it in its DAW tab. A folder includes its subfolders. Drops update changed projects, skip unchanged files, and keep existing entries and favorites. Extract ZIPs first. Dragging a row already inside Setscope onto the Ableton Live or FL Studio tab opens conversion review when that format is a supported destination.

The top bar shows a tab for each project format found in your index. Each tab has its own list, favorites, backups and search results. Use **Add folder** to expand the index. Settings shows skipped paths and switches between the examples and your library.

**Right-click a project** and choose **Show in Finder** on macOS or **Show in File Explorer** on Windows. **Remove from Setscope** hides that path across restarts, refreshes and folder scans. The original stays on disk. Drop the individual project back into Setscope to restore it with its favorite and preview history. Clearing the local index also clears the list of hidden paths.

**Source projects stay read-only.** Scanning reads project metadata and preview reads referenced media. Only an explicit conversion writes a new project folder. Reveal selects the file in Finder or Explorer. The app stores its SQLite index, favorites, preview dates and preferences in the user's application data directory. Clearing the index affects only the local catalog. Reads may update access timestamps and download online-only files. The scanner skips symbolic links, unavailable folders and some duplicate or virtual system mounts.

## Logic Pro

Drop the `.logicx` package or scan the folder containing it. On Windows, keep the extracted directory structure intact, including the `.logicx` directory name. Setscope treats a package as one project, reads the active alternative, and skips internal backups. The Size column measures project data and metadata, excluding recordings. Search by track, region, plug-in and marker names, or filter by key, tempo and track count.

The Logic Pro tab previews MIDI regions in green and audio in blue. Keep recordings in the package’s Media/Audio Files folder or the project’s adjacent Audio Files folder. Uncompressed PCM CAF recordings are supported. Missing audio is listed separately. The preview uses synthesized MIDI, a neutral mix and the starting tempo. It skips Logic instruments, processing, automation and Flex timing. Repeats, tempo changes and advanced region edits may sound different. Support is experimental and tested with Logic Pro 12.4 projects. When the arrangement cannot be read, Setscope shows available metadata and a warning.

**Convert project** offers Ableton Live or FL Studio as destinations for a Logic import. It copies supported regions, notes and available recordings. PCM CAF recordings become WAV files using up to two channels. Reassign instruments and rebuild the mix in the destination. Setscope cannot create or edit native Logic projects.

## Convert a project

1. Select a project and click **Convert project** in the top right. If the destination is visible, drag a project row onto its tab to open the same review. The button also works when you have files from only one DAW.
2. Check the source, destination, clip counts and conversion warnings. Scroll the report to see the affected instruments and recordings. **Choose another file** can select a project from outside the index. Cancel leaves the original and the library unchanged.
3. Choose **Convert to Ableton Live** or **Convert to FL Studio**, then choose a parent folder. Setscope creates a new folder and adds a number if the name is taken. It checks the exported clip count, indexes the new copy and opens its tab. **Reveal file** opens its location.
4. Open the copy in the destination DAW and check playback. Share the entire folder so recordings and presets travel with the project. Review assets, embedded file paths and rights to samples before sharing. Only open trusted projects and presets. Setscope does not load plug-ins, but the receiving DAW may.

### What transfers

| Project feature | Conversion behavior |
| --- | --- |
| Arrangement | Track order, names, approximate colors, clip placement and mute states, notes, velocities, markers, initial tempo and meter. FL Playlist overlaps and multiple rack instruments can require extra Live tracks. FL exports use 960 ticks per beat. |
| Patterns and scenes | Placed patterns and loops become independent clips. A pattern-only FLP is arranged in pattern order. For a Session-only Live Set each scene starts at a marker and lasts for its longest clip rounded up to a bar. When a Live arrangement exists, it takes precedence over Session clips. |
| Automation | Transfers arrangement tempo, volume, pan and send envelopes between Live and linked FL automation clips. Reads supported FL pattern controls and channel envelopes. Live track on/off changes become volume steps. Curves are sampled and controls can have different ranges. Recheck special curves, LFOs, overlapping clips, plug-in parameters, clip modulation and custom controller formulas. |
| Mixer | Live groups, direct outputs and returns become named FL inserts with post-fader routing. FL shared buses and parallel sends become Live groups and returns. A single channel and its insert may share one Live track. The first 125 FL inserts and 12 Live returns are available. Check pre-fader sends, feedback, boosted sends, external routing, pan laws and sidechains. A zero-level sidechain stays silent. |
| Audio | Linear warps use editable FL stretch time or Live warp markers with source trims and pitch. Nonlinear, looped or out-of-range Live PCM clips use timed WAVs with up to two channels. Original recordings and warp maps are retained separately. Check transients and pitch because stretch algorithms differ. Compressed clips with unknown duration or complex warping may lose timing or pitch changes. |
| Plug-ins | Compatible VST3 processor and controller data are embedded and saved as separate `.vstpreset` files. Use matching plug-in versions and sample libraries. Import the preset manually if needed. Unsupported devices, bypassed or nested processors and some shared mixer effects need rebuilding. Available raw state is kept as recovery data in `.bin` files. Unassigned MIDI needs an instrument in the destination. |
| Other settings | Check key, meter changes, fades, expression, tuning, swing, Session actions and host-specific processing manually. The review lists limitations. `Conversion.json` records source settings, available arrangement curves and destination routing for comparison. |

Conversion targets Live 12 and a modern FL Studio reader. The Windows checks used Live 12 Standard and FL Studio 2026 Trial. The original DAW project remains the authoritative copy. Up to 500 FL Playlist lanes, 999 FL patterns, 4,096 FL channels and 32 GiB of exported audio are supported. On failure an incomplete new folder may remain, with no change to the source.

## Preview an FL Studio project

Extract a zipped project with its samples first. Scan the folder containing the FLP and select the **FL Studio** tab. FL rows have an orange FL badge. Search includes channel names, pattern placements, markers and plug-ins. Click the badge or row to preview the project. FL Studio and its plug-ins can stay closed.

The Playlist shows the saved active arrangement with track headers on the left, saved colors, empty rows between clips, note patterns, recordings, automation shapes and markers. Click a clip to select its source in the picker. Choose a source in the picker to find its first placement. Use **PAT** to audition the selected pattern on its own, including notes outside the visible trims. A pattern-only project starts in PAT. **SONG** returns to the arrangement.

| Shortcut | FL preview action |
| --- | --- |
| Space / Ctrl+Space | Play or stop at the start point / pause or resume in place |
| L / Alt+P | Switch SONG and PAT / show or hide the clip picker |
| Home / Numpad * or / | Return to the beginning / step forward or back a bar |
| Alt + Numpad * or / | Next or previous marker |
| Numpad + or − | Select the next or previous pattern |
| Enter / Esc | Expand or restore the Playlist / dismiss a panel or leave expanded view |
| Ctrl+Enter / F5 | Focus the Playlist / return to the Playlist |
| F6 / F7 / F9 / F11 | Channel rack / selected pattern piano roll / preview mixer / project details |
| PgUp or PgDn / Ctrl+wheel | Zoom at the playhead / zoom at the pointer |
| Shift+1 through 3 / Shift+4 / Shift+5 | Zoom presets / fit the song / zoom to the picked clip |

Click a green lane light to mute, or right-click to solo. The drum button switches matching MIDI between percussion and sawtooth. On a named drum audio lane it switches between one synthesized hit per placement and the source recording. A missing drum sample can still trigger a synthesized hit. Other audio clips use available recordings. Click a track name for channels, plug-ins and recording paths. All playback changes are temporary.

The FL preview uses the saved tempo, Playlist positions and trims, track and channel mute states, and approximate levels. It reads common 32-, 60-, 80- and 88-byte Playlist records. It does not run plug-ins, emulate the FL mixer, apply automation, reproduce pitch slides or time stretching, or follow tempo and meter changes. Automation curves are visual approximations. One long drum loop produces one synthetic hit by default, so switch to the recording for the full rhythm. WavPack (`.wv`) and missing recordings can be silent. Pattern-only projects have no Playlist length in the library.

## Recognize a Live arrangement

The miniature next to each set shows the saved clip colors and positions. Refresh the index once for thumbnails of previously indexed sets. A set without clips shows its track colors. The overview strip above the ruler shows the whole song while you zoom. The clip lanes use saved track heights as a guide, with limits for readability. Track names and mixer buttons sit on the right. MIDI clips on the same track share one vertical pitch scale across the arrangement. The same pitch stays at the same height when you zoom or scroll.

## Find and audition Live Sets

- Enable the **Locators** column to sort by marker count. Search for a section name, then click the flag beside the project name to jump directly to the match. If several sections match, choose one from the list. **L** opens locator search for the selected set. **Enter** jumps to the first result.
- On a disconnected drive, reconnect it and choose **Retry preview**. Refresh keeps the cached information and favorites for folders it cannot read. It removes missing files from the index only after it can list their containing folder.
- **Cmd/Ctrl+K** focuses search. Combine terms across set names, folders, Live versions, tracks, clips, sample names, plug-ins, devices and locator names. Use the sidebar to restrict BPM, key, track count, folder and plug-ins. All requires every checked plug-in. Any matches at least one.
- Sort using column headers. Customize the table in Columns. Scroll horizontally when needed. Tracks exclude the main bus. The Plug-ins column counts instances. The inspector lists distinct names. The key is the saved scale or the most frequent clip scale, not an audio analysis. Opened means the last Setscope preview, falling back to filesystem access time captured at indexing. It cannot establish the last time Live was used.
- Select a set, or use the up and down arrows in the table. Drag the separator to resize the player. **F** expands the preview. **Esc** restores it. Click while stopped to seek. Clicks and drags snap to the nearest visible grid line in the arrangement. Zoom in for finer divisions. Locator flags retain their exact saved positions. During playback, click the ruler, a clip, a locator or the overview to set the next start without interrupting playback. Drag the playhead, ruler, clip area or overview to scrub immediately. Audio pauses while you drag and resumes on release if it was playing. **Esc** during a drag returns to the starting point. With keyboard focus on the playhead, the left and right arrows step one beat and Shift steps one bar. Hold **Cmd** on Mac or **Ctrl** on Windows and scroll up to zoom in at the pointer, down to zoom out. The **+** and **−** buttons zoom around the playhead. Click a flag to jump to a section. **Locators** lists names and jump times.
- **Space** or Play starts playback from the last point you chose. A white line marks that start position across the arrangement. Press Space again or click Stop to pause in place. The next Play starts from the white line. Space controls playback even with a button or checkbox focused. Text fields keep normal typing behavior.
- MIDI plays automatically. A lit drum icon indicates that a MIDI track name matched a percussion sound without regard to capitalization. Names like Kick, Snare, Clap and Hi-Hat use dedicated synthesized sounds. Tracks named 808 or 808 Bass use the melodic preview. Explicit drum names such as 808 Kick still select percussion. Generic drum kit tracks select sounds by MIDI note. Click the drum icon to switch that track back to sawtooth or re-enable percussion. These switches reset when the set is loaded. Saved mute settings still apply. Click **M** or **S** to change mute or solo. Click a track name for its plug-ins, Live devices, track comments and audio references.
- Stereo meters show the actual preview signal after gain and pan, before the preview volume control. Each track feeds its parent group and the main mix. Pan is shown as C at center and up to 50L or 50R at the extremes. The preview applies the saved mixer gain and pan for each track, group and main bus. Arrangement automation updates the dB and pan readouts as you play or scrub. Volume lines are red and pan lines are blue. Click **Automation** to hide or show the lines without affecting the sound. Curved transitions are approximated between breakpoints.
- **Backups** holds sets from Backup folders and timestamped crash-recovery snapshots separately from All sets, Favorites and Recently opened. Refresh once to update older indexes. Only arrangement clips contribute to playback, notes, sample references and thumbnails.
- Preview is intentionally approximate. It uses a fixed saved tempo (120 BPM fallback), track volume, pan, group mute/solo, clip gain, offsets, loops and simple time stretching between warp markers. Warped audio follows the beat grid while applying the saved semitone and cent offsets. Unwarped audio changes speed with pitch. Extreme shifts and short clips can sound grainy. It does not load plug-ins, effects, sends, other automation, instrument presets, frozen MIDI renders, comp lanes or Live's pitch-preserving warp algorithms. Return-only tracks have no independent audio. Sparse waveform overviews are estimates. MIDI probability and expressive controls are not modeled.
- WAV and AIFF PCM are read in short windows. Other supported browser-decodable formats depend on the runtime, with a 96 MiB compressed-file limit. Missing, moved, inaccessible or unsupported files can be silent. Relative project paths, saved absolute paths and common Samples folders are checked. For large projects, external drives and slow files, playback may start late or drop audio. Unsupported or corrupt sets remain listed. Parsing limits include 200 MiB compressed, 320 MiB decompressed and 1.5 million MIDI notes in a preview.
- Compatibility targets common modern Live XML, with additional older field support. The example data is independent of the file parser. A saved set can use defaults such as C Major even if the actual music is in another key.

## Developer setup

Use Node.js 24.9 or newer and npm. Install with `npm install`, run `npm start`, and use `npm test` for automated tests. `npm run smoke` exercises the desktop example library in a temporary profile on a machine with a graphical session.

Optional real-file checks use local files that are never bundled. Set `SETSCOPE_WAPROD` to the extracted directory containing `BABY DON_T HURT ME WITHOUT VOCALS.flp` and its same-named audio folder. Set `SETSCOPE_LIVE_DEMOS` to the Live 12 Core Library's `Lessons/Demo Songs` directory containing the Standard demo. Run `npm run smoke` with either or both variables. These checks cover playback, project indexing, detected tabs, conversion review, temporary exports and reopening the copies. The FL check also verifies the original file hash and seven transferred VST3 state hashes.

The source is split between the Electron main process and isolated preload bridge, the parser, media reader, scan worker and catalog in src, and the static renderer and Web Audio transport in ui. It does not start a web server.

Run `python3 scripts/package.py` on macOS to package all three distributions and a source archive. Individual targets are `win32-x64`, `darwin-arm64`, `darwin-x64` and `source`. Python 3.10+ is recommended. Place the matching official Electron runtime ZIPs in runtimes/ or use the Electron download cache. Names follow electron-v45.2.3-PLATFORM-ARCH.zip. The packager checks the digest against the installed Electron checksums before extraction and verifies the finished archives. For Windows-only packaging, run `python scripts/package.py win32-x64`. See NOTICES.md before public distribution.
