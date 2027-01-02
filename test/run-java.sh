#!/bin/bash
# Tests the setup, update and leave-detection logic without a phone. Needs: npm install in test/, libandroid-json-org-java.
set -e
cd "$(dirname "$0")/.."
CP=/usr/share/java/json-android.jar
rm -rf build/test; mkdir -p build/test
javac -nowarn -cp $CP -d build/test src/app/postgame/chess/{Problem,Http,LeaveDetector,Setup,Bot,Release,Library}.java test/app/postgame/chess/Tests.java 2>&1 | grep -v "^Note\|^Picked" || true
node test/server.mjs > build/server.log 2>&1 & SERVER=$!
trap 'kill $SERVER' EXIT
sleep 3
java -cp $CP:build/test app.postgame.chess.Tests
