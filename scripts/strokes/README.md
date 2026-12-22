# Checking the painted body off the phone

The painted body (`modules/ar-camera/ios/StrokeSuit.swift`) does its work in Metal source kept in
`StrokeShader.swift`. `build.sh` turns that same source into a library for this computer, using
clang and `metal_shim.h`:

```sh
scripts/strokes/build.sh /tmp/strokes.so
```

It exports `seed`, `fit` and `paint`, one call per stroke, with the buffers in the order the source
numbers them. Feed `fit` the 32 float4 inputs listed at the top of the source to see where the
strokes go. This checks the maths. It does not check the Swift around it, or how fast an iPhone runs it.
