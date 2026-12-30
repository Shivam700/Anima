#!/bin/bash
# Runs SwiftLint over the Swift (`npm run lint:swift`), on a Mac or on GitHub's Linux. No Xcode needed.
# The rules are in .swiftlint.yml. It fetches one fixed version and refuses it when its checksum is another.
set -euo pipefail
cd "$(dirname "$0")/.."

version=0.65.1
case "$(uname -s)-$(uname -m)" in
  Darwin-*)
    zip=portable_swiftlint.zip name=swiftlint
    sum=c1e429b0599cf1b516f369a2d9ec04eaf0e436f3c12b637df8851fa52ff694d0 ;;
  Linux-x86_64)
    zip=swiftlint_linux_amd64.zip name=swiftlint-static
    sum=caeed6f4a679c35539ffaf124f6c4ab4a8416917f7d8796279dc52b74026059d ;;
  *) echo "No SwiftLint set up for $(uname -sm)" >&2; exit 1 ;;
esac

folder="node_modules/.cache/swiftlint/$version"
if [ ! -x "$folder/$name" ]; then
  mkdir -p "$folder"
  curl -fsSL --retry 3 -o "$folder/$zip" "https://github.com/realm/SwiftLint/releases/download/$version/$zip"
  echo "$sum  $folder/$zip" | shasum -a 256 -c - >/dev/null
  unzip -qo "$folder/$zip" "$name" -d "$folder"
  rm "$folder/$zip"
fi
exec "$folder/$name" lint --quiet --no-cache --baseline .swiftlint-baseline.json "$@"
