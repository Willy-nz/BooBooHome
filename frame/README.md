# BooBooHome on a photo frame

A small Android app (6.0 and newer) that shows BooBooHome's kitchen screen, full screen, on a photo frame. Made for the NoBrand 15.6" Frameo frame (NBP-32G15-WW: Android 6.0.1, WebView 107, 1920x1080). It opens when the frame is turned on, turns to portrait or landscape, and keeps trying when it can't reach the server.

## Put it on

On the frame: Settings, About, turn on **Beta Program**, then **ADB access**. Plug it into a Windows computer with a USB data cable, and tap Allow on the frame. With Google's [platform-tools](https://developer.android.com/tools/releases/platform-tools) in Downloads, in PowerShell:

```powershell
cd $HOME\Downloads
curl.exe -Lo frame.apk https://github.com/Willy-nz/BooBooHome/releases/download/frame-v1.0.0/BooBooHomeFrame-1.0.0.apk
.\platform-tools\adb.exe install -r frame.apk
.\platform-tools\adb.exe shell am start -n nz.booboohome.frame/.FrameActivity --es address http://192.168.1.20:8098 --ei turn 1
```

The address is in the BooBooHome window on the server, under Kitchen screen. `turn` is 0 landscape, 1 portrait, 2 and 3 the same upside down. It opens by itself when the frame is turned on. (On Android 7 and newer, also run `adb shell cmd package set-home-activity nz.booboohome.frame/.FrameActivity`.)

**Its settings:** hold a finger in the top left corner for three seconds. Turn the picture, change the address, Wi-Fi, Android settings, reload.

**Take it off:** `adb uninstall nz.booboohome.frame`. Frameo is left alone and comes back.

## Working on it

`build.sh` needs the Android SDK; GitHub builds it, tries it on emulators and releases it as `frame-v<version>` when `version.txt` changes (`.github/workflows/frame.yml`). Those releases are never marked latest: the server's update button follows the latest release.

`frame.keystore` is in the repository on purpose. Android only installs an update signed with the same key, and that's all this one does. The app is only ever put on by cable, by someone the frame has allowed, and that person could install anything. Don't use this key for anything else.
