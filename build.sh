#!/bin/bash
# Builds Postgame.apk. Needs a JDK and the Ubuntu packages:
#   aapt apksigner zipalign dalvik-exchange android-sdk-platform-23
# Signing key: set KEYSTORE and KEYPASS, or a throwaway key is made.
set -e
cd "$(dirname "$0")"
JAR=/usr/lib/android-sdk/platforms/android-23/android.jar
O=build; rm -rf $O; mkdir -p $O/gen $O/classes
aapt package -f -m -J $O/gen -M AndroidManifest.xml -S res -I $JAR
javac -nowarn -Xlint:-options -source 8 -target 8 -bootclasspath $JAR -d $O/classes $(find src $O/gen -name '*.java')
dalvik-exchange --dex --min-sdk-version=26 --output=$O/classes.dex $O/classes
aapt package -f -M AndroidManifest.xml -S res -A assets -I $JAR -F $O/raw.apk
(cd $O && aapt add raw.apk classes.dex >/dev/null)
zipalign -f 4 $O/raw.apk $O/aligned.apk
if [ -z "$KEYSTORE" ]; then
  KEYSTORE=$O/test.keystore; KEYPASS=testing
  keytool -genkeypair -keystore $KEYSTORE -storepass $KEYPASS -alias postgame -keyalg RSA -keysize 3072 -validity 10000 -dname CN=Test 2>/dev/null
fi
export KEYPASS
apksigner sign --ks "$KEYSTORE" --ks-pass env:KEYPASS --ks-key-alias postgame --min-sdk-version 26 --out Postgame.apk $O/aligned.apk
rm -f Postgame.apk.idsig
apksigner verify --verbose --min-sdk-version 26 Postgame.apk | head -6
ls -l Postgame.apk
