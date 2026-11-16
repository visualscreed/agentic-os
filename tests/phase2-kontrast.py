#!/usr/bin/env python3
"""Kontrast der Phase-2-Belege (WCAG AA), Verfahren wie design-v11/prototype/tools/auswerten11.py (D1h–D1k), ohne Zusatzpakete:
   python3 -I tests/phase2-kontrast.py <roh-ordner> <belege-ordner>
Liest je Ansicht <name>.json (Textrechtecke, Farbe, Schrift, Deckkraft, dpr, Unschärfe-Flächen) und <name>.bg.rgb (rohe RGB-Bytes des
Hintergrunds, Text per CSSOM unsichtbar; geschrieben von tests/phase2-belege.mjs). Je Text: Textfarbe mit Deckkraft über jedes Pixel des
Rechtecks gemischt, Kontrast je Pixel, davon das 5. Perzentil; Soll 4,5 : 1, ab 24 px bzw. 18,66 px fett 3 : 1.
Schreibt <belege-ordner>/kontrast.md und unschaerfe.md; letzte Ausgabezeile: Zusammenfassung als JSON."""
import json, os, re, sys, glob

roh, ziel = sys.argv[1], sys.argv[2]
LIN = [((c / 255) / 12.92) if c / 255 <= 0.04045 else (((c / 255) + 0.055) / 1.055) ** 2.4 for c in range(256)]
def lum(r, g, b): return 0.2126 * LIN[r] + 0.7152 * LIN[g] + 0.0722 * LIN[b]
def lin_f(c):
    c = c / 255
    return c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4

zeilen, blur, alle_schlecht, alle_texte, tiefst = [], [], [], 0, None
for f in sorted(glob.glob(os.path.join(roh, '*.json'))):
    name = os.path.basename(f)[:-5]
    if name == 'ergebnis': continue
    d = json.load(open(f)); S = d['dpr']; W, H = d['bg_w'], d['bg_h']
    bg = open(f[:-5] + '.bg.rgb', 'rb').read()
    werte = []
    for e in d['els']:
        m = re.findall(r'[\d.]+', e['color']); r, g, b = [float(x) for x in m[:3]]; a = (float(m[3]) if len(m) > 3 else 1.0) * e['op']
        x0, y0 = max(0, int(round((e['x'] + 1) * S))), max(0, int(round((e['y'] + 1) * S)))
        x1, y1 = min(W, int(round((e['x'] + e['w'] - 1) * S))), min(H, int(round((e['y'] + e['h'] - 1) * S)))
        if x1 <= x0 or y1 <= y0: continue
        cs = []
        for y in range(y0, y1):
            zeile = y * W * 3
            for x in range(x0, x1):
                i = zeile + x * 3; br, bgg, bb = bg[i], bg[i + 1], bg[i + 2]
                lb = lum(br, bgg, bb)
                lt = 0.2126 * lin_f(br * (1 - a) + r * a) + 0.7152 * lin_f(bgg * (1 - a) + g * a) + 0.0722 * lin_f(bb * (1 - a) + b * a)
                cs.append((max(lb, lt) + 0.05) / (min(lb, lt) + 0.05))
        cs.sort(); p5 = cs[int(0.05 * (len(cs) - 1))]
        gross = e['fs'] >= 24 or (e['fs'] >= 18.66 and e['fw'] >= 700); soll = 3.0 if gross else 4.5
        werte.append((p5, soll, e['cls'], e['t']))
    werte.sort(); alle_texte += len(werte)
    schlecht = [w for w in werte if w[0] < w[1]]
    alle_schlecht += [(name,) + w for w in schlecht]
    if werte and (tiefst is None or werte[0][0] < tiefst[0]): tiefst = (werte[0][0], name, werte[0][3])
    t = f'{werte[0][0]:.2f} : 1 ({werte[0][2]} „{werte[0][3]}“)' if werte else '–'
    zeilen.append(f'| {name} | {len(werte)} | **{len(schlecht)}** | {t} |')
    blur.append(f'| {name} | **{d["blur"]["n"]}** | {", ".join(sorted(set(d["blur"]["klassen"])))} |')

k = ['# Kontrast Phase 2 (WCAG AA)', '', 'Gemessen nur Texte in den D1k-Bausteinen (Antwortfeld, Ticket, Eingabe, Zustellung, Unterwegs, Bezug, Nur lesen, HQ-Kapsel, Inbox-Zeilen) der Browser-Belege. Verfahren wie `design-v11/prototype/tools/shots11.mjs --messen` + `auswerten11.py`: `tests/phase2-belege.mjs` + `python3 -I tests/phase2-kontrast.py` (5. Perzentil der Pixel-Kontraste im Textrechteck; Soll 4,5 : 1, ab 24 px bzw. 18,66 px fett 3 : 1).', '',
     '| Ansicht | Texte | unter Soll | schlechtester Wert |', '|---|---|---|---|'] + zeilen
k += ['', f'**Ansichten: {len(zeilen)} · Texte: {alle_texte} · unter Soll gesamt: {len(alle_schlecht)}**', '']
if alle_schlecht:
    k += ['| Ansicht | Wert | Soll | Klasse | Text |', '|---|---|---|---|---|'] + [f'| {n} | {w:.2f} | {s} | {c} | {t} |' for n, w, s, c, t in alle_schlecht]
open(os.path.join(ziel, 'kontrast.md'), 'w').write('\n'.join(k) + '\n')
u = ['# Unschärfe-Flächen Phase 2', '', 'Gezählt: sichtbare Elemente mit berechnetem `backdrop-filter` ≠ none (Budget: Handy ≤ 4, Desktop ≤ 13).', '', '| Ansicht | Flächen | Klassen |', '|---|---|---|'] + blur
open(os.path.join(ziel, 'unschaerfe.md'), 'w').write('\n'.join(u) + '\n')
print(json.dumps({'ansichten': len(zeilen), 'texte': alle_texte, 'unter': len(alle_schlecht), 'tiefst': f'{tiefst[0]:.2f} : 1 ({tiefst[1]}, „{tiefst[2]}“)' if tiefst else '–',
                  'unter_liste': [f'{n}: {w:.2f} < {s} ({c} „{t}“)' for n, w, s, c, t in alle_schlecht][:40]}, ensure_ascii=False))
