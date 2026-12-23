#!/bin/zsh
# Finder에서 두 번 누르면 서버를 켜고 브라우저를 연다.
cd "${0:A:h}"
node server.js --open
