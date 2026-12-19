"""Branded SportsVIA PDF of the Working with Children Checks guide, with illustrated example cards.
Usage: python3 build.py guide.md out.pdf"""
import re, sys, html, markdown
from playwright.sync_api import sync_playwright

src, out = sys.argv[1], sys.argv[2]
md = open(src, encoding='utf-8').read()
# Title and byline come from the cover page
md = re.sub(r'^# .*\n+', '', md, count=1)
md = re.sub(r'^Dec 19, 2026 · @Cal\n+', '', md, count=1, flags=re.M)

LIME, INK, DEEP = '#c8f55a', '#0b1a10', '#12301c'

def card(state):
    """An illustration of where things are on each state's card (not the real design: no crests or logos)."""
    S = {
        'QLD': dict(band='#1d5fc4', title='Blue card', sub='Working with Children Check', fields=[('Name', 'ALEX SAMPLE'), ('Card number', '1234567/1'), ('Expiry', '01/01/2029')], big='P', ask=['Card number', 'Expiry date', 'P (paid) or V (volunteer)']),
        'NSW': dict(phone=True, band='#2aa7e8', title='Working with Children Check', fields=[('Name', 'Alex Sample'), ('Check number', 'WWC0123456E'), ('Expiry', '12 May 2030'), ('Type of clearance', 'Valid for paid and unpaid work')], ask=['Check number (WWC…E or WWC…V)', 'Expiry date', 'Type of clearance', 'A screenshot from the Service NSW app: there is no card']),
        'VIC': dict(band='#1f5fbf', title='Working with Children Check', sub='Victoria', fields=[('Card no.', '234567A-01'), ('Name', 'ALEX SAMPLE'), ('Expiry', '01-06-2031'), ('Type', 'EMPLOYEE')], ask=['Card no. (top right on the real card)', 'Expiry date', 'Type: EMPLOYEE or VOLUNTEER'], note='Organisations check status on the Service Victoria status checker: seeing the card isn’t enough.'),
        'WA': dict(band='#7b4592', title='Working with Children Check', sub='Western Australia', fields=[('Name', 'ALEX SAMPLE'), ('Date of birth', '11 OCT 1990'), ('Notice number', '123 456'), ('Expiry date', '11 DEC 2028')], ask=['Notice number', 'Expiry date']),
        'TAS': dict(band='#3aa7c9', title='Working with Vulnerable People', sub='Tasmania', foot='EMPLOYEE/VOLUNTEER', fields=[('Registration No.', '060623279'), ('Expires', '22 NOV 2028'), ('Name', 'SAMPLE ALEX')], ask=['Registration No. (keep the leading zero)', 'Expiry date', 'Class along the bottom: EMPLOYEE/VOLUNTEER or VOLUNTEERING'], note='Employers check it with the RWVP checking tool: the card itself isn’t proof.'),
        'ACT': dict(band='#4b2a8c', title='Working with Vulnerable People', sub='General registration · ACT', fields=[('Name', 'SAMPLE Alex'), ('Registration No.', '75776552'), ('Registration expiry', '07/11/2030')], ask=['Registration number (digits only)', 'Registration type: general, role-based or conditional', 'Any conditions or restrictions', 'Expiry date']),
        'NT': dict(band='#ef8a1f', title='working with children', sub='Northern Territory', fields=[('Name', 'Alex Sample'), ('Date of birth', '12/05/1990'), ('Notice number', '133429'), ('Expiry date', '18/10/2028')], ask=['Notice number', 'Expiry date']),
    }.get(state)
    if state == 'SA':
        svg = f'''<svg viewBox="0 0 300 230" width="280"><rect x="1" y="1" width="298" height="228" rx="10" fill="#fff" stroke="#d6dbd7"/>
          <rect x="1" y="1" width="298" height="34" rx="10" fill="#0e5a7a"/><rect x="1" y="20" width="298" height="15" fill="#0e5a7a"/>
          <text x="16" y="23" font-size="11" font-weight="800" fill="#fff">Outcome email · DHS Screening Unit</text>
          <text x="16" y="52" font-size="8" fill="#55615a">REFERENCE: 11223344</text>
          <rect x="10" y="58" width="150" height="22" rx="5" fill="{LIME}" fill-opacity=".28" stroke="#7fbb1c" stroke-width="1.4"/>
          <text x="16" y="73" font-size="11" font-weight="800" fill="{INK}">Unique Id: SRN 1234-5678</text>
          <rect x="10" y="84" width="150" height="20" rx="5" fill="{LIME}" fill-opacity=".28" stroke="#7fbb1c" stroke-width="1.4"/>
          <text x="16" y="98" font-size="9.5" font-weight="700" fill="{INK}">Issue date: 6/04/2026</text>
          <text x="150" y="128" text-anchor="middle" font-size="10.5" font-weight="800" fill="{INK}" text-decoration="underline">Working With Children Check – CLEARED</text>
          <text x="150" y="146" text-anchor="middle" font-size="9.5" fill="{INK}">Alex Sample, 7/09/1993</text>
          <rect x="24" y="158" width="252" height="10" rx="3" fill="#e6ebe7"/><rect x="24" y="174" width="220" height="10" rx="3" fill="#e6ebe7"/><rect x="24" y="190" width="236" height="10" rx="3" fill="#e6ebe7"/>
          <text x="150" y="220" text-anchor="middle" font-size="7.5" fill="#8a948e" letter-spacing=".05em">ILLUSTRATION · NOT A REAL EMAIL</text></svg>'''
        ask = ''.join(f'<li>{html.escape(a)}</li>' for a in ['Screening Reference Number (SRN)', 'Date it was issued (it lasts 5 years)', 'Employee, volunteer or tertiary student', 'The outcome email: there is no card'])
        return f'<figure class="card-ex">{svg}<figcaption><b>What SportsVIA asks for</b><ul>{ask}</ul><span>Organisations then verify it in the Screening SA organisation portal and upload the Certificate of Interrogation.</span></figcaption></figure>'
    if not S: return ''
    rows = ''
    y = (92 if len(S['fields']) <= 3 else 86) if not S.get('phone') else 118
    step = 33 if (len(S['fields']) <= 3 or S.get('phone')) else 26
    for k, v in S['fields']:
        hl = any(a.split(' (')[0].split(':')[0].lower() in k.lower() or k.lower() in a.lower() for a in S['ask']) or ('expir' in k.lower() and any('expir' in a.lower() for a in S['ask']))
        if hl: rows += f'<rect x="{18 if not S.get("phone") else 30}" y="{y-13}" width="{180 if not S.get("phone") else 190}" height="{min(30, step - 2)}" rx="5" fill="{LIME}" fill-opacity=".28" stroke="#7fbb1c" stroke-width="1.4"/>'
        x = 24 if not S.get('phone') else 36
        rows += f'<text x="{x}" y="{y-2}" font-size="7.5" fill="#55615a" letter-spacing=".04em">{html.escape(k.upper())}</text><text x="{x}" y="{y+11}" font-size="11.5" font-weight="700" fill="{INK}">{html.escape(v)}</text>'
        y += step
    if S.get('phone'):
        svg = f'''<svg viewBox="0 0 250 300" width="190"><rect x="14" y="2" width="222" height="296" rx="30" fill="#1c1f1d"/><rect x="24" y="22" width="202" height="258" rx="14" fill="#eef4f8"/>
          <rect x="24" y="22" width="202" height="46" rx="14" fill="{S['band']}"/><rect x="24" y="52" width="202" height="16" fill="{S['band']}"/>
          <text x="125" y="50" text-anchor="middle" font-size="11" font-weight="800" fill="#fff">{html.escape(S['title'])}</text>{rows}
          <text x="125" y="292" text-anchor="middle" font-size="7" fill="#8a948e">ILLUSTRATION · NOT A REAL CHECK</text></svg>'''
    else:
        svg = f'''<svg viewBox="0 0 340 214" width="300"><rect x="1" y="1" width="338" height="212" rx="16" fill="#f7f8f6" stroke="#d6dbd7"/>
          <path d="M1 17 a16 16 0 0 1 16 -16 h306 a16 16 0 0 1 16 16 v46 h-338z" fill="{S['band']}"/>
          <text x="20" y="30" font-size="14" font-weight="800" fill="#fff">{html.escape(S['title'])}</text>{f'<text x="20" y="48" font-size="9.5" fill="#fff" fill-opacity=".9">{html.escape(S["sub"])}</text>' if S.get('sub') else ''}
          {f'<text x="314" y="50" text-anchor="end" font-size="38" font-weight="900" fill="#fff">{S["big"]}</text>' if S.get('big') else ''}
          <rect x="236" y="76" width="84" height="104" rx="8" fill="#dfe4e0"/><circle cx="278" cy="112" r="17" fill="#b9c2bc"/><path d="M248 172 q30 -42 60 0z" fill="#b9c2bc"/>
          {f'<rect x="1" y="182" width="338" height="18" fill="{S["band"]}"/><rect x="104" y="183" width="132" height="16" rx="4" fill="none" stroke="{LIME}" stroke-width="2"/><text x="170" y="195" text-anchor="middle" font-size="10" font-weight="800" fill="{INK}">{S["foot"]}</text>' if S.get('foot') else ''}
          {rows}<text x="170" y="{212 if S.get('foot') else 204}" text-anchor="middle" font-size="7.5" fill="#8a948e" letter-spacing=".05em">ILLUSTRATION · NOT A REAL CARD</text></svg>'''
    ask = ''.join(f'<li>{html.escape(a)}</li>' for a in S['ask'])
    return f'<figure class="card-ex">{svg}<figcaption><b>What SportsVIA asks for</b><ul>{ask}</ul><span>{html.escape(S.get('note') or 'Highlighted on the example. Layout simplified; your card may look different.')}</span></figcaption></figure>'

STATE_OF = {'Queensland': 'QLD', 'New South Wales': 'NSW', 'Victoria': 'VIC', 'Australian Capital Territory': 'ACT', 'Tasmania': 'TAS', 'South Australia': 'SA', 'Western Australia': 'WA', 'Northern Territory': 'NT'}
body = markdown.markdown(md, extensions=['tables', 'sane_lists'])
# Put each state's example card after its first paragraph, and start each state on a new page
def place(m):
    name = re.sub('<[^>]+>', '', m.group(1)).split(':')[0].strip()
    st = STATE_OF.get(name)
    return f'<h2 class="state">{m.group(1)}</h2>{m.group(2)}{card(st) if st else ""}' if st else m.group(0)
body = re.sub(r'<h2>(.*?)</h2>\s*(<p>.*?</p>)', place, body, flags=re.S)
body = body.replace('<h2>Questions organisations ask</h2>', '<h2 class="state">Questions organisations ask</h2>')

orb = open('public/brand/orb.svg').read()
page = f'''<!doctype html><html><head><meta charset="utf-8"><style>
@page {{ size: A4; margin: 18mm 16mm 18mm 16mm; }}
body {{ font-family: 'Plus Jakarta Sans', 'DM Sans', 'Inter', sans-serif; color: {INK}; font-size: 10.6pt; line-height: 1.5; margin: 0; }}
.cover {{ height: 261mm; margin: -18mm -16mm 0; padding: 26mm 20mm; background: radial-gradient(120% 90% at 80% 10%, #1f4a2b, {INK} 70%); color: #fff; display: flex; flex-direction: column; page-break-after: always; box-sizing: border-box; }}
.brand {{ display: flex; align-items: center; gap: 12px; font-size: 22pt; font-weight: 800; }} .brand svg {{ width: 46px; height: 46px; }} .brand b {{ color: {LIME}; }}
.cover h1 {{ font-size: 34pt; line-height: 1.1; margin: auto 0 10mm; font-weight: 800; letter-spacing: -.01em; }}
.cover h1 span {{ color: {LIME}; }}
.cover p {{ font-size: 13pt; color: #cfe0d3; max-width: 140mm; margin: 0 0 6mm; }}
.cover .meta {{ font-size: 10pt; color: #9fb5a5; border-top: 1px solid rgba(255,255,255,.18); padding-top: 5mm; margin-top: 10mm; }}
.chips {{ display: flex; flex-wrap: wrap; gap: 6px; margin-top: 4mm; }} .chips span {{ border: 1px solid rgba(200,245,90,.5); color: {LIME}; border-radius: 999px; padding: 3px 10px; font-size: 9pt; font-weight: 700; }}
h2 {{ font-size: 17pt; margin: 9mm 0 3mm; padding-bottom: 2mm; border-bottom: 3px solid {LIME}; font-weight: 800; }}
h2.state {{ page-break-before: always; margin-top: 0; }}
h3 {{ font-size: 12pt; margin: 6mm 0 2mm; color: {DEEP}; }}
p, li {{ orphans: 3; widows: 3; }} ul {{ padding-left: 5mm; }} li {{ margin: 1.2mm 0; }}
a {{ color: #2f6b0a; text-decoration: none; border-bottom: 1px solid #c8e59a; }}
table {{ border-collapse: collapse; width: 100%; font-size: 8.6pt; margin: 3mm 0; page-break-inside: auto; }}
th {{ background: {INK}; color: {LIME}; text-align: left; padding: 5px 6px; font-weight: 700; }} td {{ padding: 5px 6px; border-bottom: 1px solid #dfe5e0; vertical-align: top; }}
tr:nth-child(even) td {{ background: #f4f8f1; }} tr {{ page-break-inside: avoid; }}
.card-ex {{ display: flex; gap: 7mm; align-items: center; background: #f2f7ee; border: 1px solid #dce8d2; border-radius: 12px; padding: 5mm; margin: 4mm 0 5mm; page-break-inside: avoid; }}
.card-ex svg {{ flex: none; font-family: 'Plus Jakarta Sans', 'DM Sans', sans-serif; }}
.card-ex figcaption {{ font-size: 9.5pt; }} .card-ex ul {{ margin: 2mm 0; }} .card-ex figcaption span {{ display: block; font-size: 8pt; color: #66736b; }}
</style></head><body>
<section class="cover"><div class="brand">{orb}<span>Sports<b>VIA</b></span></div>
<h1>Working with Children Checks<br><span>a guide for every state and territory</span></h1>
<p>What each check is called, how to get one and keep it current, and what organisations must do, for sport, aquatics and recreation.</p>
<div class="chips"><span>QLD</span><span>NSW</span><span>VIC</span><span>ACT</span><span>TAS</span><span>SA</span><span>WA</span><span>NT</span><span>Territories</span></div>
<div class="meta">Checked against official government pages, December 2026. A plain-English summary, not legal advice: confirm details with the screening agency.<br>sportsvia.csdhello.workers.dev</div></section>
{body}
</body></html>'''
open('guide.html', 'w', encoding='utf-8').write(page)
with sync_playwright() as p:
    b = p.chromium.launch(executable_path='/usr/bin/google-chrome')
    pg = b.new_page(); pg.set_content(page, wait_until='load')
    foot = f'<div style="width:100%;font-size:7.5pt;color:#7a867e;padding:0 16mm;display:flex;justify-content:space-between;font-family:sans-serif"><span>Sports<b style="color:#4c7d12">VIA</b> · Working with Children Checks guide</span><span><span class="pageNumber"></span> / <span class="totalPages"></span></span></div>'
    pg.pdf(path=out, format='A4', print_background=True, display_header_footer=True, header_template='<div></div>', footer_template=foot,
           margin={'top': '18mm', 'bottom': '18mm', 'left': '16mm', 'right': '16mm'})
    b.close()
print('ok')
