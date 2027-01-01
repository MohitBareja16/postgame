#!/bin/bash
# Builds Postgame.apk. Needs a JDK, and the Android SDK in ANDROID_HOME with platform 36 and its build tools
# (GitHub's machines have both). Signing key: set KEYSTORE and KEYPASS, or a throwaway key is made.
set -e
cd "$(dirname "$0")"
JAR=${ANDROID_HOME:?}/platforms/android-36/android.jar
TOOLS=$(ls -d "$ANDROID_HOME"/build-tools/36.* | sort -V | tail -1)
O=build/app; rm -rf ./build/app; mkdir -p $O/gen $O/classes $O/dex
"$TOOLS/aapt2" compile --dir res -o $O/res.zip
"$TOOLS/aapt2" link -I "$JAR" --manifest AndroidManifest.xml -A assets --java $O/gen -o $O/raw.apk $O/res.zip
javac -nowarn -Xlint:-options -source 8 -target 8 -bootclasspath "$JAR" -d $O/classes $(find src $O/gen -name '*.java')
"$TOOLS/d8" --release --min-api 26 --lib "$JAR" --output $O/dex $(find $O/classes -name '*.class')
(cd $O/dex && zip -qX ../raw.apk classes.dex)
"$TOOLS/zipalign" -f 4 $O/raw.apk $O/aligned.apk
if [ -z "$KEYSTORE" ]; then
  KEYSTORE=$O/test.keystore; KEYPASS=testing
  keytool -genkeypair -keystore $KEYSTORE -storepass $KEYPASS -alias postgame -keyalg RSA -keysize 3072 -validity 10000 -dname CN=Test 2>/dev/null
fi
export KEYPASS
"$TOOLS/apksigner" sign --ks "$KEYSTORE" --ks-pass env:KEYPASS --ks-key-alias postgame --min-sdk-version 26 --out Postgame.apk $O/aligned.apk
rm -f Postgame.apk.idsig
"$TOOLS/apksigner" verify --verbose --min-sdk-version 26 Postgame.apk | head -4
"$TOOLS/aapt2" dump badging Postgame.apk | grep -E "^package|dkVersion"
ls -l Postgame.apk
