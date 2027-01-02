#!/bin/bash
# Makes assets/ui/chess.js: the bot's chess.js as a plain script that older Android web views can read. Needs esbuild.
cd "$(dirname "$0")/.."
{ echo '// chess.js 1.4 by Jeff Hlywa, BSD 2-Clause (licenses/chess.js-BSD-2-Clause.txt). Made by tools/make-ui-chess.sh.'
  ${ESBUILD:-npx esbuild} assets/bot/chess.js --bundle --format=iife --global-name=ChessJS --target=chrome67 --minify; } > assets/ui/chess.js
