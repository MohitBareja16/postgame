#!/bin/bash
# Runs test/android.mjs against the emulator that adb can see.
cd "$(dirname "$0")/.."
node test/server.mjs > build/server.log 2>&1 & SERVER=$!
sleep 3
node test/android.mjs; RESULT=$?
kill $SERVER
[ $RESULT = 0 ] || tail -40 build/server.log
exit $RESULT
