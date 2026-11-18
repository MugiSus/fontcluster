#!/usr/bin/env bash
# Build FontCluster's private WebKitGTK runtime; never install into the host OS.
# Requires WebKitGTK development dependencies, Clang/LLD, CMake, Ninja, Ruby,
# Python, Perl, gperf, unifdef and wayland-protocols. No test targets are enabled.
# Usage: bash packaging/linux/build-webkitgtk.sh [work-directory]
# Override CMAKE_BUILD_PARALLEL_LEVEL to suit available RAM (default: 4).
set -euo pipefail

script_dir=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)
project_dir=$(cd -- "$script_dir/../.." && pwd)
work_dir=${1:-"$project_dir/output/webkitgtk-build"}
mkdir -p -- "$work_dir/downloads"
work_dir=$(cd -- "$work_dir" && pwd)

webkit_version=2.54.1
archive="$work_dir/downloads/webkitgtk-$webkit_version.tar.xz"
source_dir="$work_dir/webkitgtk-$webkit_version"

if [[ ! -f "$archive" ]]; then
  curl --fail --location --output "$archive" \
    "https://webkitgtk.org/releases/webkitgtk-$webkit_version.tar.xz"
fi
printf '%s  %s\n' \
  ea0bbb02dbdbc596874a4e7ad35b66645b3e0a232bd0e4081de5ed92eb0a397d \
  "$archive" | sha256sum --check

if [[ ! -d "$source_dir" ]]; then
  tar -xf "$archive" -C "$work_dir"
fi
for patch_file in "$script_dir/webkitgtk-display-refresh.patch" "$script_dir/webkitgtk-wayland-fractional-scale.patch"; do
  if ! patch --directory="$source_dir" -p1 --reverse --dry-run --silent < "$patch_file"; then
    patch --directory="$source_dir" -p1 --forward < "$patch_file"
  fi
done

# GTK3 + libsoup3 is the ABI used by Tauri/Wry (libwebkit2gtk-4.1.so.0).
# Keep the sandbox enabled and keep the system's display/GPU backend selection.
CC=${CC:-clang} CXX=${CXX:-clang++} cmake \
  -S "$source_dir" -B "$work_dir/build" -G Ninja \
  -DPORT=GTK -DUSE_GTK4=OFF \
  -DCMAKE_BUILD_TYPE=Release -DCMAKE_INSTALL_PREFIX=/usr \
  -DCMAKE_INSTALL_LIBDIR=lib -DCMAKE_INSTALL_LIBEXECDIR=lib \
  -DCMAKE_C_FLAGS=-fcf-protection=none \
  -DCMAKE_CXX_FLAGS=-fcf-protection=none \
  -DCMAKE_EXE_LINKER_FLAGS=-fuse-ld=lld \
  -DCMAKE_SHARED_LINKER_FLAGS=-fuse-ld=lld \
  -DENABLE_API_TESTS=OFF -DENABLE_LAYOUT_TESTS=OFF \
  -DENABLE_DOCUMENTATION=OFF -DENABLE_INTROSPECTION=OFF \
  -DENABLE_MINIBROWSER=OFF -DENABLE_WEBDRIVER=OFF \
  -DENABLE_SPEECH_SYNTHESIS=OFF -DUSE_FLITE=OFF \
  -DUSE_LIBBACKTRACE=OFF -DUSE_SYSPROF_CAPTURE=OFF \
  -DUSE_SYSTEM_SYSPROF_CAPTURE=OFF

cmake --build "$work_dir/build" --parallel "${CMAKE_BUILD_PARALLEL_LEVEL:-4}"
DESTDIR="$work_dir/stage" cmake --install "$work_dir/build" --strip
printf 'Private WebKitGTK runtime staged at %s\n' "$work_dir/stage/usr"
