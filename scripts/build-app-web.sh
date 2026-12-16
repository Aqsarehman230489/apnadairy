#!/usr/bin/env bash
# builds the web version of the ApnaDairy app into public/app, so the website serves it at /app
# (for showing the app on a laptop). run from the repo root: bash scripts/build-app-web.sh
set -euo pipefail
root="$(cd "$(dirname "$0")/.." && pwd)"
cd "$root/MobileApp/frontend"
export EXPO_PUBLIC_SUPABASE_URL=https://aquatwwnpvnmirkqnhlp.supabase.co
export EXPO_PUBLIC_SUPABASE_ANON_KEY="$(node -e "console.log(require('./eas.json').build.production.env.EXPO_PUBLIC_SUPABASE_ANON_KEY)")"
export CI=1
rm -rf "$root/public/app"
npx expo export --platform web --output-dir "$root/public/app"
# the product photos are 2 to 3 MB each: make them small enough for a browser
python3 - "$root/public/app" <<'PY'
import sys, pathlib
from PIL import Image
for f in pathlib.Path(sys.argv[1]).rglob('*'):
    if f.suffix.lower() in ('.png', '.jpg', '.jpeg') and f.stat().st_size > 300_000:
        im = Image.open(f); im.thumbnail((900, 900))
        im.save(f, optimize=True) if f.suffix.lower() == '.png' else im.save(f, quality=82, optimize=True)
PY
rm -f "$root/public/app/metadata.json"
# git ignores every node_modules folder, so the fonts and icons would never reach the website: move them
if [ -d "$root/public/app/assets/node_modules" ]; then
  mv "$root/public/app/assets/node_modules" "$root/public/app/assets/vendor"
  grep -rl "/app/assets/node_modules/" "$root/public/app" | xargs sed -i 's#/app/assets/node_modules/#/app/assets/vendor/#g'
fi
# on a laptop the app opens inside a phone frame (phone.html); on a phone, or inside the frame, it runs as it is
cp "$root/MobileApp/frontend/web/phone.html" "$root/public/app/phone.html"
python3 - "$root/public/app/index.html" <<'PY'
import sys
p = sys.argv[1]; s = open(p).read()
js = ("<script>(function(){try{if(window.self!==window.top)return;if(window.innerWidth<700)return;"
      "if(/[?&]noframe/.test(location.search))return;"
      "location.replace('/app/phone.html?path='+encodeURIComponent(location.pathname+location.search+location.hash));"
      "}catch(e){}})();</script>")
if 'phone.html?path=' not in s:
    s = s.replace('<head>', '<head>\n    ' + js, 1)
# no scroll bars inside the app (a phone has none); scrolling still works
css = '<style>*{scrollbar-width:none}*::-webkit-scrollbar{display:none}</style>'
if css not in s:
    s = s.replace('</head>', '  ' + css + '\n</head>', 1)
open(p, 'w').write(s)
PY
du -sh "$root/public/app"
