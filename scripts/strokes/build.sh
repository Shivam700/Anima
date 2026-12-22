#!/bin/sh
# Builds the suit's Metal source for this computer: build.sh <output .so>
set -e
here=$(cd "$(dirname "$0")" && pwd)
{
  echo '#include "metal_shim.h"'
  sed -n '/^#include <metal_stdlib>/,/^"""#/p' "$here/../../modules/ar-camera/ios/StrokeShader.swift" |
    sed -e '/^#include/d' -e '/^using namespace/d' -e '/^"""#/d' -e 's/\[\[[^]]*\]\]//g'
} | clang++ -std=c++17 -O2 -shared -fPIC -I "$here" -x c++ - -o "$1"
