#!/bin/sh
set -eu
cd "$(dirname "$0")/.."
./scripts/build.sh

name="Blood iOS Canvas"
app="dist/$name.app"
rm -rf "$app"
mkdir -p "$app/Contents/MacOS" "$app/Contents/Resources"
swiftc -O -target arm64-apple-macosx15.0 -framework Cocoa -framework WebKit \
  macos/AppDelegate.swift -o "$app/Contents/MacOS/$name"
strip -x "$app/Contents/MacOS/$name"
cp macos/Info.plist "$app/Contents/Info.plist"
cp -R ios_canvas web samples "$app/Contents/Resources/"
codesign --force --sign - "$app/Contents/Resources/ios_canvas"
codesign --force --sign - "$app"
du -sh "$app"
