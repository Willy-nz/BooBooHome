#!/usr/bin/env bash
# Builds frame/out/BooBooHomeFrame-<version>.apk with the Android SDK's own tools (GitHub's Ubuntu machines have them).
set -euo pipefail
cd "$(dirname "$0")"
version=$(tr -d '[:space:]' < version.txt)
IFS=. read -r a b c <<< "$version"
code=$((a * 10000 + b * 100 + c))
tools=$(ls -d "$ANDROID_HOME"/build-tools/*/ | sort -V | tail -1)
jar=$(ls -d "$ANDROID_HOME"/platforms/android-*/android.jar | sort -V | tail -1)
rm -rf out && mkdir -p out/classes out/dex
"${tools}aapt2" compile --dir res -o out/res.zip
"${tools}aapt2" link -I "$jar" --manifest AndroidManifest.xml --version-code "$code" --version-name "$version" -o out/base.apk out/res.zip
javac -nowarn -source 8 -target 8 -encoding UTF-8 -classpath "$jar" -d out/classes $(find src -name '*.java')
"${tools}d8" --release --min-api 23 --lib "$jar" --output out/dex $(find out/classes -name '*.class')
(cd out/dex && zip -q ../base.apk classes.dex)
"${tools}zipalign" -f 4 out/base.apk out/aligned.apk
# This key is public on purpose (README.md says why). It only has to stay the same, so a new version installs over the old one.
"${tools}apksigner" sign --ks frame.keystore --ks-pass pass:booboohome --min-sdk-version 23 --out "out/BooBooHomeFrame-$version.apk" out/aligned.apk
"${tools}apksigner" verify --min-sdk-version 23 "out/BooBooHomeFrame-$version.apk"
echo "Built out/BooBooHomeFrame-$version.apk ($(stat -c %s "out/BooBooHomeFrame-$version.apk") bytes)"
