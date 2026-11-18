# Native Wayland WebKitGTK runtime

**Experimental: sustained 120 FPS has not been achieved.** See
[INVESTIGATION.md](INVESTIGATION.md) for measured results and remaining work.

FontCluster uses Tauri/Wry with GTK3 and WebKitGTK's `4.1` ABI (libsoup3).
`webkitgtk-display-refresh.patch` applies to the official WebKitGTK 2.54.1
release. It changes the timer fallback's nominal refresh rate to the selected
GDK monitor's refresh rate, retaining 60 Hz when no rate is available. It also
preserves fractional milliseconds in the timer interval.

This addresses the 60 Hz fallback when DRM vblank is unavailable. On the affected
Arch/NVIDIA system, libdrm's `vbltest -M nvidia-drm` returns `EOPNOTSUPP` and the
WebKit vblank thread waits on a timer. Disabling WebKit's
`PreferPageRenderingUpdatesNear60FPS` preference alone cannot raise that timer's
nominal rate.

The existing WebKit screen manager owns monitor information and its display-link
code owns scheduling. No graph state or application animation scheduler is added.
Moving the window between monitors uses WebKit's existing display-ID handling.
Changing a monitor's refresh rate in place still follows upstream's cached
display-link behavior; restart the application after such a change.

## Build

Install the WebKitGTK development dependencies for the build distribution,
including GTK3, libsoup3, GStreamer, ICU, HarfBuzz, libdrm, Mesa headers, Wayland
protocols, Clang/LLD, CMake, Ninja, Ruby with ERB/JSON, Python, Perl, gperf and
unifdef. Use the same distribution baseline as the intended application bundle.
An Arch-built runtime is intended for the local Arch build, not as a replacement
for a bundle targeting an older glibc baseline.

```sh
bash packaging/linux/build-webkitgtk.sh
bash packaging/linux/build-gtk3.sh
pnpm tauri build --no-bundle
pnpm tauri bundle --bundles appimage --no-sign \
  --config '{"bundle":{"createUpdaterArtifacts":false}}'
GTK_RUNTIME_STAGE="$PWD/output/gtk-build/stage/usr" bash packaging/linux/bundle-webkitgtk.sh
```

The WebKit helper verifies the source archive SHA-256, applies the patch, builds
with four parallel jobs by default, and installs with `DESTDIR` under
`output/webkitgtk-build/stage`. Set `CMAKE_BUILD_PARALLEL_LEVEL` to adjust memory
usage. It never installs into the host OS and does not enable test targets.

The GTK helper requires Meson, GTK3 build dependencies and wayland-protocols
1.31 or newer for the fractional-scale-v1 and viewporter descriptions.
It verifies the GTK 3.24.52 archive, applies the Wayland patches and stages the
matching GDK and GTK libraries locally. Set `GTK_RUNTIME_STAGE` to that
stage's `usr` directory when packaging. Omitting it builds the WebKit-only
variant. Keep the GTK archive, patch and applicable license notices with the
corresponding source for distributed modified binaries.

The bundle helper copies Tauri's generated AppDir into a fresh directory under
`output/webkitgtk-build`, replaces WebKit and JavaScriptCore together with the
matching WebKit workers and injected bundle, and invokes the existing Tauri
linuxdeploy/GTK tools. Those tools resolve dependencies, set RPATHs and relocate
WebKit's compiled `/usr` paths. `WEBKIT_EXEC_PATH` is a developer-build facility
upstream and is deliberately not used as a release relocation mechanism.

The resulting local AppImage is printed by the helper. The ordinary Tauri bundle
and the staged WebKit libraries remain intact. Both scripts accept an alternate
work directory; the bundle helper also accepts a base AppDir as its second
argument. `TAURI_BUNDLE_TOOLS_DIR` can point at an alternate Tauri tools cache.
For offline packaging, set linuxdeploy's `LDAI_RUNTIME_FILE` to a previously
downloaded official AppImage runtime for the target architecture.

On KDE Wayland, the window identifies itself as `FontCluster`. For the
titlebar icon when integrating a portable AppImage, register its
`FontCluster.desktop` with the desktop, point `Exec` at the installed
AppImage and install the bundled icon or use its absolute path for `Icon`.
KWin needs to resolve the entry outside the AppImage mount.

## Runtime inspection

Launch the generated AppImage in the native Wayland session with
`GDK_BACKEND=wayland`. WebKit's existing `WEBKIT_DRAW_FPS=1` option displays its
compositor FPS counter. Measure while continuously dragging the graph on the
120 Hz display; idle content does not continuously render. Confirm filter
interaction as well as display changes between the 120 Hz and 60 Hz monitors.
A higher nominal timer rate does not by itself prove sustained 120 fps.

The first private-runtime measurement still reached only 57–59 compositor FPS.
Further diagnostics confirmed that the display link selected 120 Hz and the
page requested 120 FPS with the near-60 preference disabled, while GTK's paint
clock reported a 16,667-microsecond refresh interval. Thus this WebKit patch
alone does not resolve the observed cap. The additional GTK patch supplies
the current monitor interval on the Wayland OpenGL paint path and makes the
compositor's current output mode available to the Linux WebView adapter.
FontCluster uses that mode and GDK logical geometry to correct the graph's
backing resolution on fractionally scaled displays. Other runtimes continue
to use the browser's device pixel ratio.

With the fractional-scale patches, the Wayland toplevel consumes the
compositor's per-surface preferred scale. GDK allocates its SHM and EGL
buffers in physical pixels and uses a viewport destination in logical pixels.
The GTK3 WebView uses the same scale for its page and GL texture. For a
3200×1800 window at 120%, the canvas and presentation buffers are 3840×2160.
The Linux adapter keeps the previous canvas correction for older runtimes.
Compositors without the two protocols retain GTK's integer window buffers.

On these GPU windows GDK uses a Cairo recording surface for the paint that
precedes GL composition. Opaque WebKit content can cover most of that paint,
so only the remaining GTK regions need to be rasterized. The change is local
to the window paint and respects an explicit GDK rendering-mode override.

On the investigated RTX 3060, selecting WebKitGTK's TextureMapper compositor
with `WEBKIT_USE_SKIA_FOR_COMPOSITION=0` also improved sustained fullscreen
panning. This is a per-launch choice for that machine. For measurements, use
`WEBKIT_SHOW_FPS=0.5` to read compositor samples in the Web Inspector.

On the investigated NVIDIA system, the new AppImage exited with Wayland
protocol error 71 without `__NV_DISABLE_EXPLICIT_SYNC=1`. It stayed running
with that per-process setting, matching the earlier working application launch:

```sh
__NV_DISABLE_EXPLICIT_SYNC=1 WEBKIT_USE_SKIA_FOR_COMPOSITION=0 \
  /path/to/FontCluster-native-wayland.AppImage
```

This driver workaround is not forced into the bundle. Its need on other systems
has not been established, and sustained FPS and filter behavior must still be
checked in the running application.

The Tauri application also disables the near-60-fps preference through WebKit's
public feature API. Tao's updated native decorations and GTK's named graph
cursors address the titlebar and SVG cursor scaling separately.

For a distributed modified runtime, keep the exact upstream source archive,
patch, build instructions and applicable upstream license notices alongside the
release's corresponding-source materials. Updating WebKit requires refreshing
the pinned version/hash, reapplying the patch and verifying the private runtime
and workers together. The host WebKit package does not update a bundled copy.
