# Setscope third-party notices

Setscope is an independent project browser. Ableton and Live are trademarks of their respective owners. This application is not affiliated with or endorsed by Ableton. Product names in the fictional examples identify the kind of metadata displayed. No plug-in software, presets, Ableton code, project files or sample packs are included.

## Runtime components

- Electron 45.2.3 is distributed under the MIT license. The runtime license and third-party credits are bundled as LICENSE and LICENSES.chromium.html. See [Electron sources](https://github.com/electron/electron/tree/v45.2.3) and its [dependency revisions](https://github.com/electron/electron/blob/v45.2.3/DEPS).
- sax 1.6.1 is distributed under the [Blue Oak Model License 1.0.0](https://blueoakcouncil.org/license/1.0.0). Its license is included in LICENSE-sax.md and in the module directory.
- This app uses the FFmpeg libraries supplied with Electron, under the GNU Lesser General Public License version 2.1 or later. They are shared libraries. Setscope does not modify their source. See the bundled Chromium credits, [FFmpeg licensing](https://ffmpeg.org/legal.html), [Chromium FFmpeg source](https://chromium.googlesource.com/chromium/third_party/ffmpeg/), and [LGPL 2.1](https://www.gnu.org/licenses/old-licenses/lgpl-2.1.html). No restriction is imposed on replacement of these libraries or reverse engineering for debugging modifications to them as allowed by their license.
- Node.js, Chromium and their components are included as part of Electron. Review the associated third-party notices, including the [Node.js license](https://github.com/nodejs/node/blob/v24.22.2/LICENSE).

## Distribution checklist

The source package is intended for private development. No proprietary plug-in SDK, paid audio engine, noncommercial library, or third-party audio sample is required. The build utilities resedit and pe-library are MIT licensed and are not shipped in the app.

Before commercial redistribution, retain the notices and satisfy the source-distribution conditions for each shipped runtime, including making the matching FFmpeg source, build settings and any patches available alongside the downloads. The upstream links above are references. These test archives do not include that separate source bundle. Verify the exact binary revisions, applicable codec and trademark rights, and your distribution terms. The project name is a working name and has not been cleared as a trademark. Sign and notarize release builds with your own developer credentials.
