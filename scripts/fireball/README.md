# Making the fireball

The app's fireball is a flipbook: `modules/ar-camera/ios/assets/fireball.png` and `fireball.json`.
Change the fire in `simulate.py` (the settings at the top), then, from an empty folder:

```bash
S=/path/to/Anima/scripts/fireball
python3.11 -m venv sim && sim/bin/pip install numpy scipy numba
python3.13 -m venv blender && blender/bin/pip install bpy==5.3.1 numpy   # Blender as a Python package

for clip in hold fly burst; do sim/bin/python $S/simulate.py $clip 208 $clip; done
blender/bin/python $S/render.py 0 1
blender/bin/python $S/pack.py fr /path/to/Anima/modules/ar-camera/ios/assets
```

It takes about a quarter of an hour. The pictures hold heat (red) and smoke (green), not colours: the app puts
the colours on (`Palette` in `Fireball.swift`).
