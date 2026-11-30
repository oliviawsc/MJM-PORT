#!/usr/bin/env python3
"""
Build script: generates standalone app pages from stock/index.html.
Run: python3 build.py
Re-run whenever stock/index.html changes.
"""
import os
import shutil

MODULES = [
    {'dir': 'mgmtreport',  'title': 'Management Report',  'section': 'mgmtreport'},
    {'dir': 'ffbrecord',   'title': 'FFB Production',      'section': 'ffbrecord'},
    {'dir': 'rainfall',    'title': 'Rainfall',            'section': 'rainfall'},
    {'dir': 'carlos',      'title': 'Carlos',              'section': 'carlos'},
    {'dir': 'weighbridge', 'title': 'Weighbridge',         'section': 'weighbridge'},
]

with open('stock/index.html', 'r', encoding='utf-8') as f:
    source = f.read()

for m in MODULES:
    section = m['section']
    seed = f"try {{ sessionStorage.setItem('opp_active_section', '{section}'); }} catch(e) {{}}"

    content = source

    # 1. Update page title.
    content = content.replace(
        '<title>OilPalm Stock — Inventory Management</title>',
        f'<title>{m["title"]}</title>',
        1
    )

    # 2. Insert section seed BEFORE var APP_BUILD so it runs even if APP_BUILD redirects.
    content = content.replace(
        "var APP_BUILD = '",
        seed + "\nvar APP_BUILD = '",
        1
    )

    # 3. Insert section seed AFTER the APP_BUILD IIFE closing `})();` so it overrides
    #    any stale opp_pending_nav that the IIFE may have written to sessionStorage.
    content = content.replace(
        "    } catch (_pne) {}\n})();\n(function () {\n    try {\n        var raw = localStorage.getItem('opp_auth_session');",
        f"    }} catch (_pne) {{}}\n}})();\n{seed}\n(function () {{\n    try {{\n        var raw = localStorage.getItem('opp_auth_session');",
        1
    )

    out_dir = m['dir']
    os.makedirs(out_dir, exist_ok=True)

    out_file = f'{out_dir}/index.html'
    with open(out_file, 'w', encoding='utf-8') as f:
        f.write(content)

    shutil.copy('stock/sw.js', f'{out_dir}/sw.js')
    print(f'Generated {out_file}')

print('Done.')
