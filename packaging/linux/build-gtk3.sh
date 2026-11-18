#!/usr/bin/env bash
# Build an app-private GTK3/GDK pair. Never install into the host OS.
# Usage: bash packaging/linux/build-gtk3.sh [work-directory]
set -euo pipefail

script_dir=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)
project_dir=$(cd -- "$script_dir/../.." && pwd)
work_dir=${1:-"$project_dir/output/gtk-build"}
mkdir -p -- "$work_dir"
work_dir=$(cd -- "$work_dir" && pwd)

gtk_version=3.24.52
archive="$work_dir/gtk-$gtk_version.tar.xz"
source_dir="$work_dir/gtk-$gtk_version"

if [[ ! -f "$archive" ]]; then
  curl --fail --location --output "$archive" \
    "https://download.gnome.org/sources/gtk/3.24/gtk-$gtk_version.tar.xz"
fi
printf '%s  %s\n' \
  80931fa472a77b9a164f6740e3c0b444fac6770054632d35a7ff9d679e5e7b9f \
  "$archive" | sha256sum --check

if [[ ! -d "$source_dir" ]]; then
  tar -xf "$archive" -C "$work_dir"
fi
for patch_file in "$script_dir/gtk3-wayland-gl-refresh.patch" "$script_dir/gtk3-wayland-fractional-scale.patch"; do
  if ! patch --directory="$source_dir" -p1 --reverse --dry-run --silent < "$patch_file"; then
    patch --directory="$source_dir" -p1 --forward < "$patch_file"
  fi
done

setup_args=()
if [[ -f "$work_dir/build/meson-private/coredata.dat" ]]; then
  setup_args+=(--reconfigure)
fi
meson setup "${setup_args[@]}" "$work_dir/build" "$source_dir" \
  --prefix=/usr --libdir=lib --buildtype=release \
  -Dx11_backend=true -Dwayland_backend=true -Dbroadway_backend=true \
  -Dtests=false -Dinstalled_tests=false -Ddemos=false -Dexamples=false \
  -Dintrospection=false -Dgtk_doc=false -Dman=false \
  -Dprint_backends=file -Dcolord=no -Dcloudproviders=false \
  -Dtracker3=false -Dprofiler=false
meson compile -C "$work_dir/build" -j "${GTK_BUILD_JOBS:-4}"
DESTDIR="$work_dir/stage" meson install -C "$work_dir/build" --no-rebuild
printf 'Private GTK3 runtime staged at %s\n' "$work_dir/stage/usr"
