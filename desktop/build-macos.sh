#!/usr/bin/env bash
set -euo pipefail

if [[ "$(uname -s)" != Darwin ]]; then
  printf '%s\n' '请在 macOS 上构建菜单栏应用。' >&2
  exit 1
fi

cd "$(dirname "$0")/.."
node_version="$(node -p 'process.version')"
runtime_arch="$(node -p 'process.arch')"
swift_arch="$runtime_arch"
if [[ "$runtime_arch" == x64 ]]; then
  swift_arch=x86_64
fi
output="$PWD/artifacts"
staging="$(mktemp -d)"
trap 'rm -rf "$staging"' EXIT

npm run build
app="$staging/LinkBench.app"
resources="$app/Contents/Resources"
service="$resources/Service"
service_version="$(cat desktop/service-version.txt)"
[[ "$service_version" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]]
iconset="$staging/AppIcon.iconset"
mkdir -p "$app/Contents/MacOS" "$service" "$iconset" "$output"
cp desktop/Info.plist "$app/Contents/Info.plist"
swift desktop/render-icon.swift desktop/assets/AppIcon.svg "$iconset"
iconutil -c icns -o "$resources/AppIcon.icns" "$iconset"
cp desktop/assets/GitHub.svg desktop/assets/Octicons-LICENSE "$resources/"
swiftc -O -target "$swift_arch-apple-macosx12.0" desktop/LinkBench.swift desktop/LinkBenchService.swift -o "$app/Contents/MacOS/LinkBench"

runtime="node-$node_version-darwin-$runtime_arch"
runtime_url="https://nodejs.org/dist/$node_version"
(
  cd "$staging"
  curl -fsSL "$runtime_url/SHASUMS256.txt" -o SHASUMS256.txt
  curl -fsSL "$runtime_url/$runtime.tar.gz" -o "$runtime.tar.gz"
  awk -v archive="$runtime.tar.gz" '$2 == archive' SHASUMS256.txt | shasum -a 256 -c -
  tar -xf "$runtime.tar.gz" "$runtime/bin/node" "$runtime/LICENSE"
)
cp "$staging/$runtime/bin/node" "$service/node"
cp "$staging/$runtime/LICENSE" "$service/Node-LICENSE"
cp LICENSE "$service/LICENSE"
cp package.json package-lock.json "$service/"
cp -R dist "$service/"
(cd "$service" && npm ci --omit=dev)
rm -rf "$service/node_modules/.bin"
rm -f "$service/package-lock.json"

printf '{"version":"%s","architecture":"%s"}\n' "$service_version" "$swift_arch" > "$service/service.json"
codesign --force --deep --sign - "$app"
service_archive="$output/LinkBench-service-macOS-$swift_arch.zip"
ditto -c -k --keepParent "$service" "$staging/LinkBench-service.zip"
mv "$staging/LinkBench-service.zip" "$service_archive"
archive="$output/LinkBench-macOS-$swift_arch.zip"
ditto -c -k --keepParent "$app" "$staging/LinkBench.zip"
mv "$staging/LinkBench.zip" "$archive"
printf '应用安装包 %s\n' "$archive"
printf '服务安装包 %s\n' "$service_archive"
