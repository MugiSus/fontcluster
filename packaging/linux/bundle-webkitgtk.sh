#!/usr/bin/env bash
# Overlay a private WebKit runtime onto Tauri's generated AppDir, then let
# Tauri's existing linuxdeploy tools resolve dependencies and relocate paths.
# Usage: bash packaging/linux/bundle-webkitgtk.sh [work-directory] [base-AppDir]
set -euo pipefail

script_dir=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)
project_dir=$(cd -- "$script_dir/../.." && pwd)
work_dir=${1:-"$project_dir/output/webkitgtk-build"}
work_dir=$(cd -- "$work_dir" && pwd)
base_appdir=${2:-"$project_dir/src-tauri/target/release/bundle/appimage/FontCluster.AppDir"}
stage="$work_dir/stage/usr"
tools_dir=${TAURI_BUNDLE_TOOLS_DIR:-"${XDG_CACHE_HOME:-$HOME/.cache}/tauri"}
bundle_arch=$(uname -m)
linuxdeploy="$tools_dir/linuxdeploy-07333c6-$bundle_arch.AppImage"

for required in \
  "$base_appdir/AppRun" \
  "$stage/lib/libwebkit2gtk-4.1.so.0" \
  "$stage/lib/libjavascriptcoregtk-4.1.so.0" \
  "$stage/lib/webkit2gtk-4.1/WebKitWebProcess" \
  "$stage/lib/webkit2gtk-4.1/WebKitNetworkProcess" \
  "$stage/lib/webkit2gtk-4.1/WebKitGPUProcess" \
  "$stage/lib/webkit2gtk-4.1/injected-bundle/libwebkit2gtkinjectedbundle.so" \
  "$linuxdeploy" \
  "$tools_dir/AppRun-$bundle_arch" \
  "$tools_dir/linuxdeploy-plugin-gtk.sh"; do
  if [[ ! -f "$required" ]]; then
    printf 'Required build artifact is missing: %s\n' "$required" >&2
    exit 1
  fi
done

# Do not overwrite the ordinary Tauri bundle or the staged, unrelocated runtime.
bundle_dir=$(mktemp -d "$work_dir/appimage.XXXXXX")
appdir="$bundle_dir/FontCluster.AppDir"
cp -a -- "$base_appdir" "$appdir"
# Start from Tauri's original launcher so the GTK hook is wrapped only once.
cp -- "$tools_dir/AppRun-$bundle_arch" "$appdir/AppRun"
rm -f -- "$appdir/AppRun.wrapped"

# The Tauri bundler copies host workers from several hard-coded directories.
# Replace every such copy, including lib64 on Arch, with matching private ones.
worker_dependencies=()
mkdir -p -- "$appdir/usr/lib/webkit2gtk-4.1"
for libdir in "$appdir/usr/lib" "$appdir/usr/lib64" "$appdir/usr/libexec"; do
  if [[ -d "$libdir/webkit2gtk-4.1" ]]; then
    rm -rf -- "$libdir/webkit2gtk-4.1"
    cp -a -- "$stage/lib/webkit2gtk-4.1" "$libdir/"
    worker_dependencies+=(--deploy-deps-only "$libdir/webkit2gtk-4.1")
  fi
done
find "$appdir/usr" \( -name 'libwebkit2gtk-4.1.so*' -o -name 'libjavascriptcoregtk-4.1.so*' \) -delete

# linuxdeploy copies the selected libraries and their dependencies, patches
# RPATHs, and its GTK plugin performs the standard AppImage /usr relocation.
export LD_LIBRARY_PATH="$stage/lib${LD_LIBRARY_PATH:+:$LD_LIBRARY_PATH}"
export PATH="$tools_dir:$PATH"
export APPIMAGE_EXTRACT_AND_RUN=1
export ARCH="$bundle_arch"
export LDAI_OUTPUT="$bundle_dir/FontCluster-native-wayland.AppImage"
"$linuxdeploy" --appimage-extract-and-run \
  --appdir "$appdir" \
  --library "$stage/lib/libwebkit2gtk-4.1.so.0" \
  --library "$stage/lib/libjavascriptcoregtk-4.1.so.0" \
  "${worker_dependencies[@]}" \
  --plugin gtk --output appimage

printf 'Private WebKitGTK AppImage: %s\n' "$LDAI_OUTPUT"
