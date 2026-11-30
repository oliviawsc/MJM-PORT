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

    # 3. After the APP_BUILD IIFE closing `})();`:
    #    a) Re-seed sessionStorage (overrides any opp_pending_nav the IIFE wrote)
    #    b) Clear opp_pending_nav from localStorage so the post-bootApp _pnavApply
    #       block (which runs at 50ms/300ms/1000ms/3000ms/5000ms) finds nothing and
    #       cannot override the section back to 'home'.
    clear_pnav = "try { localStorage.removeItem('opp_pending_nav'); } catch(e) {}"
    content = content.replace(
        "    } catch (_pne) {}\n})();\n(function () {\n    try {\n        var raw = localStorage.getItem('opp_auth_session');",
        f"    }} catch (_pne) {{}}\n}})();\n{seed}\n{clear_pnav}\n(function () {{\n    try {{\n        var raw = localStorage.getItem('opp_auth_session');",
        1
    )

    # 4. Skip the boot-time permission guard unconditionally.
    #    Standalone apps are reached via the portal which already verified access.
    #    Without this, non-superadmin users whose DB permissions don't explicitly
    #    grant a section are redirected to 'home' every time.
    content = content.replace(
        "const _guardSkipForPortal = !!(new URLSearchParams(window.location.search).get('module'));",
        "const _guardSkipForPortal = true; // standalone app — portal verified access",
        1
    )

    # 5. Set the correct section active in the static HTML so the right content
    #    is visible even before JavaScript runs (belt-and-suspenders with the seeds).
    content = content.replace(
        '<section id="home" class="page-section active">',
        '<section id="home" class="page-section">',
        1
    )
    content = content.replace(
        f'<section id="{section}" class="page-section">',
        f'<section id="{section}" class="page-section active">',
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
