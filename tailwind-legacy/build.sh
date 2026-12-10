#!/bin/sh
# Builds the Tailwind CSS of the static pages (they used the Tailwind CDN, which
# compiled CSS in every visitor's browser on every page load). Run from the repo
# root after changing classes in these pages, then commit the .css files:
#   sh tailwind-legacy/build.sh
set -e
for p in stock rainfall ffbrecord carlos budget; do
  npx -y tailwindcss@3.4.17 -c tailwind-legacy/$p.config.cjs -i tailwind-legacy/input.css -o $p/tw.css --minify
done
