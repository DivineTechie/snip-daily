# Android emulator checks

Run the screens and the motion demo in Chrome on an Android emulator and audit them over the DevTools protocol.

```bash
# 1. serve the project root
python3 -m http.server 8792 --bind 127.0.0.1
# 2. boot the AVD (Pixel 7, API 35)
ANDROID_SDK_ROOT=~/development/android-sdk ~/development/android-sdk/emulator/emulator -avd loop_pixel
# 3. open Chrome on any page and forward its DevTools socket
adb shell am start -n com.android.chrome/com.google.android.apps.chrome.Main -a android.intent.action.VIEW -d "http://10.0.2.2:8792/assets/screens/01-inline-post-phone.html"
adb forward tcp:9333 localabstract:chrome_devtools_remote
# 4. run the checks (Node 22+); screenshots land in the folder you pass
node tools/android/check-layout.mjs /tmp/snip-shots
node tools/android/check-motion.mjs /tmp/snip-shots
```

`check-layout.mjs` loads the inline post in both states at 320–430px wide and reports paper size, tap-target sizes, overlapping blocks and anything outside the 512px post, then checks the result card at two phone sizes.
`check-motion.mjs` plays the unfold and reports frame times.

## Results, 14 Nov 2026 (Pixel 7 AVD, Android 15, Chrome 124, 412 x 783 CSS px)

- Inline post: no overlap and nothing outside the post at 320, 360, 390, 400, 412 and 430px. Paper 238–266px. Fold tiles 60–97 x 52px, ticks 44 x 44px.
- Expanded screens 02–06: fit with no scrolling at 360x640, 360x740, 412x783, 412x870 and 430x932, except the result card, which scrolls at 360x640.
- First load of the inline post: load event 0.3 s, first contentful paint 0.6 s on a cold page (2.1 s on one run of the Monday state).
- Unfold animation: mean 37–39 ms per frame (about 26 fps), 95th percentile 67 ms, and a 270–470 ms hitch on the first frame while sprites are built.

An emulator is not a phone: its graphics go through the host, so the frame times are a warning, not a measurement. Still to do on a real device: touch feel, sound, and the Reddit app's own webview.

## Unfold performance, 14 Nov 2026 (after the first run above)

```bash
node tools/android/bench-unfold.mjs "fold=eighth" "fold=eighth&motionScale=1"   # frame times; any demo query string works
node tools/android/check-unfold.mjs /tmp/snip-shots                             # final frame identical after real playback?
```

Keep a single Chrome tab open: background tabs get no animation frames. The scripts turn the browser cache off,
because Chrome otherwise serves yesterday's modules.

- What the emulator itself costs: an idle page holds 16.7 ms; any visible canvas change, even one pixel, takes about 25 ms.
- Unfold, paper in flight: about 45 ms per frame at full resolution, 33 ms at half (the new default when a device is slow).
- Whole unfold sequence (`check-motion.mjs`): eighth 39.1 → 24.9 ms mean, worst frame 467 → 67 ms; twelfth 36.8 → 25.5 ms, worst 267 → 133 ms.
- `check-unfold.mjs`: all five folds end pixel-identical to the static render after playback, and a paused frame is back at full resolution.
