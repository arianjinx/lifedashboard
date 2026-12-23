#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/../apps/app/icon"
for size in 180 192 512; do
  rsvg-convert -w "$size" -h "$size" icon.svg | magick - -alpha off -strip "icon-$size.png"
done
body=$(sed '1d;$d' icon.svg)
printf '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1024 1024"><clipPath id="c"><rect x="100" y="100" width="824" height="824" rx="185"/></clipPath><g clip-path="url(#c)"><rect width="1024" height="1024" fill="#121315"/><g transform="translate(100 100) scale(.8047)">%s</g></g></svg>' "$body" |
  rsvg-convert -w 1024 -h 1024 | magick - -strip mac-1024.png
