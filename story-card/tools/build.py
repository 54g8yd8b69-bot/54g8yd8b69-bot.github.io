#!/usr/bin/env python3
"""Builds story-card/index.html: one self-contained page (three.js, fonts, styles and scripts inlined).
  python3 story-card/tools/build.py                      the site copy, written to story-card/index.html
  python3 story-card/tools/build.py --artifact out.html  the Claude artifact copy (no site CSP or manifest, icon inlined)
Edit the files in src/ and rebuild; never edit index.html by hand."""
import base64, pathlib, sys
root = pathlib.Path(__file__).resolve().parent.parent
src, vendor = root / 'src', root / 'vendor'
def font(family, weight, file):
    b64 = base64.b64encode((vendor / 'fonts' / file).read_bytes()).decode()
    return "@font-face{font-family:'%s';font-style:normal;font-weight:%s;font-display:swap;src:url(data:font/woff2;base64,%s) format('woff2')}" % (family, weight, b64)
fonts = '\n'.join([font('Fredoka', 500, 'fredoka-latin-500-normal.woff2'), font('Fredoka', 600, 'fredoka-latin-600-normal.woff2'), font('Fredoka', 700, 'fredoka-latin-700-normal.woff2'),
                   font('Andika', 400, 'andika-latin-400-normal.woff2'), font('Andika', 700, 'andika-latin-700-normal.woff2')])
html = (src / 'index.src.html').read_text(encoding='utf-8')
parts = {'/*__FONTS__*/': fonts, '/*__CSS__*/': (src / 'app.css').read_text(encoding='utf-8'),
         '/*__THREE__*/': (vendor / 'three.min.js').read_text(encoding='utf-8'), '/*__QR__*/': (vendor / 'qrcode-generator-1.4.4.js').read_text(encoding='utf-8'),
         '/*__ENGINE__*/': (src / 'engine.js').read_text(encoding='utf-8'), '/*__STORIES__*/': (src / 'stories.js').read_text(encoding='utf-8'), '/*__UI__*/': (src / 'ui.js').read_text(encoding='utf-8')}
for k, v in parts.items():
    assert k in html, k
    assert '</script' not in v.lower(), 'a script closes early in ' + k
    html = html.replace(k, v)
args = [a for a in sys.argv[1:] if a != '--artifact']
if '--artifact' in sys.argv:
    import re
    html = re.sub(r'<meta http-equiv="Content-Security-Policy"[^>]*>\n', '', html)
    html = html.replace('<link rel="manifest" href="manifest.webmanifest">\n', '')
    icon = "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 64 64'%3E%3Crect width='64' height='64' rx='15' fill='%23B9A3E3'/%3E%3Cpath d='M22 12c-7 0-12 5.4-12 13 0 6.600 2.200 10.800 4.400 16.800 2.200 6.400 2.400 13.600 6.600 13.600 3.600 0 3.600-6.400 5.600-10.800 1.400-3.200 3.200-4.600 5.400-4.600s4 1.400 5.400 4.600c2 4.400 2 10.800 5.600 10.800 4.200 0 4.400-7.200 6.600-13.600 2.200-6 4.400-10.200 4.400-16.800 0-7.600-5-13-12-13-5 0-7.200 2.800-10 2.800S27 12 22 12z' fill='%23fff' stroke='%233D2B4F' stroke-width='3'/%3E%3Ccircle cx='25' cy='25' r='2.600' fill='%233D2B4F'/%3E%3Ccircle cx='39' cy='25' r='2.600' fill='%233D2B4F'/%3E%3Cpath d='M26 31c3.400 3.600 8.600 3.600 12 0' fill='none' stroke='%233D2B4F' stroke-width='3' stroke-linecap='round'/%3E%3C/svg%3E"
    html = html.replace('<link rel="icon" href="/icons/icon-192.png">', '<link rel="icon" href="%s">' % icon)
    assert 'Content-Security-Policy' not in html and 'manifest.webmanifest' not in html
out = pathlib.Path(args[0]) if args else root / 'index.html'
out.write_text(html, encoding='utf-8')
print('wrote', out, len(html.encode()) // 1024, 'KB')
