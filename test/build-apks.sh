#!/bin/bash
# Builds what the emulator test needs: the app pointed at test/server.mjs (twice, to test updating), and a stand-in for chess.com.
set -e
cd "$(dirname "$0")/.."
rm -rf ./build/apks
mkdir -p build/apks
OUT=$PWD/build/apks
export KEYSTORE=$OUT/test.keystore KEYPASS=testing
keytool -genkeypair -keystore "$KEYSTORE" -storepass $KEYPASS -alias postgame -keyalg RSA -keysize 2048 -validity 1000 -dname CN=Test 2>/dev/null
pack() { # folder, version, file, version code
  mkdir -p "$OUT/$1"
  cp -r AndroidManifest.xml assets res src build.sh "$OUT/$1/"
  ( cd "$OUT/$1"
    sed -i "s/versionCode=\"[0-9]*\" android:versionName=\"[^\"]*\"/versionCode=\"$4\" android:versionName=\"$2\"/; s/usesCleartextTraffic=\"false\"/usesCleartextTraffic=\"true\" android:debuggable=\"true\"/" AndroidManifest.xml
    python3 - <<'P'
H = 'http://10.0.2.2:8799'
def edit(name, *pairs):
    path = 'src/app/postgame/chess/' + name; s = open(path).read()
    for a, b in pairs:
        assert a in s, a; s = s.replace(a, b)
    open(path, 'w').write(s)
edit('Setup.java', ('"https://api.chess.com/pub/player/"', f'"{H}/chess/"'), ('"https://api.cloudflare.com/client/v4"', f'"{H}/cf"'), ('"https://%s.%s.workers.dev"', f'"{H}/w/%s/%s"'),
     (r'"https://([a-z0-9-]+)\\.([a-z0-9-]+)\\.workers\\.dev/ping/', f'"{H}/w/([a-z0-9-]+)/([a-z0-9-]+)/ping/'))
edit('Release.java', ('"https://api.github.com/repos/" + REPO + "/releases/latest"', f'"{H}/release"'), ('"https://github.com/" + REPO + "/releases/download/"', f'"{H}/file/"'))
edit('MainActivity.java', ('        web = new WebView(this);', '        WebView.setWebContentsDebuggingEnabled(true);\n        web = new WebView(this);'))
P
    ./build.sh > build.log 2>&1 || { cat build.log; exit 1; }
    mv Postgame.apk "$OUT/$3" )
}
NOW=$(sed -n 's/.*versionName="\([^"]*\)".*/\1/p' AndroidManifest.xml)
pack a "$NOW" app.apk 1000
pack b 99.0 Postgame.apk 2000
JAR=$ANDROID_HOME/platforms/android-36/android.jar; TOOLS=$(ls -d "$ANDROID_HOME"/build-tools/36.* | sort -V | tail -1); C=$OUT/chess; mkdir -p "$C/classes" "$C/dex"
javac -nowarn -Xlint:-options -source 8 -target 8 -bootclasspath "$JAR" -d "$C/classes" test/fakechess/src/com/chess/Board.java
"$TOOLS/d8" --min-api 26 --lib "$JAR" --output "$C/dex" "$C/classes/com/chess/Board.class"
"$TOOLS/aapt2" link -I "$JAR" --manifest test/fakechess/AndroidManifest.xml -o "$C/raw.apk"
(cd "$C/dex" && zip -qX ../raw.apk classes.dex)
"$TOOLS/zipalign" -f 4 "$C/raw.apk" "$C/aligned.apk"
"$TOOLS/apksigner" sign --ks "$KEYSTORE" --ks-pass env:KEYPASS --ks-key-alias postgame --min-sdk-version 26 --out "$OUT/chess.apk" "$C/aligned.apk"
ls -l "$OUT"/*.apk
