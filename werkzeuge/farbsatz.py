#!/usr/bin/env python3
"""D1j: Standard-Farbsatz für Projekte prüfen (und die Reihenfolge wählen).
Aufruf: python3 -I werkzeuge/farbsatz.py [--ordnen] [--fest=N] [satz.json] [bericht.md]
  satz.json   Standard: server/projekt-farben.json (neben diesem Werkzeug im Repo)
  bericht.md  optional: der Bericht wird zusätzlich in diese Datei geschrieben
Prüft je Eintrag [dunkel, hell, Körper]:
  1) Kontrast (WCAG 2.x): dunkel auf dunklem Glas, hell auf hellem Glas, jeweils satte Füllung und ungünstigste Stelle über dem Himmel;
     dazu das Zeichen in der Projekt-Marke (dunkel: Ton dunkel auf Nachtgrund mit 42 % Körper; hell: Ton hell auf hellem Inlay mit 26 % Körper).
  2) Farbfehlsichtigkeit: Körpertöne der NACHBARN auf der Bahn (Platzregel aus server/projekte.mjs, nachgebaut) bei 2 bis 20 Projekten,
     simuliert nach Machado et al. 2009 (Stärke 1,0) für Deuteranopie, Protanopie, Tritanopie; Abstand CIE76 ΔE in Lab.
--ordnen sucht die Reihenfolge der Einträge, die den kleinsten Nachbarabstand (über alle Sehweisen und Mengen) am größten macht.
Übernommen aus design-v10/prototype/tools/farbsatz.py; ohne numpy (nur Standardbibliothek), damit es mit dem System-Python läuft.
Exit-Code 1, wenn ein Kontrastwert unter 4,5 : 1 liegt.
"""
import sys, json, math, random, os

HERE = os.path.dirname(os.path.abspath(__file__))
SATZ_STANDARD = os.path.join(HERE, '..', 'server', 'projekt-farben.json')

# Machado et al. 2009, Stärke 1,0 (lineares RGB)
MAT = {
    'Deuteranopie': [[0.367322, 0.860646, -0.227968], [0.280085, 0.672501, 0.047413], [-0.011820, 0.042940, 0.968881]],
    'Protanopie': [[0.152286, 1.052583, -0.204868], [0.114503, 0.786281, 0.099216], [-0.003882, -0.048116, 1.051998]],
    'Tritanopie': [[1.255528, -0.076749, -0.178779], [-0.078411, 0.930809, 0.147602], [0.004733, 0.691367, 0.303900]],
}
XYZ = [[0.4124, 0.3576, 0.1805], [0.2126, 0.7152, 0.0722], [0.0193, 0.1192, 0.9505]]
WEISSPUNKT = (0.95047, 1.0, 1.08883)

def mal(m, v): return tuple(sum(m[r][k] * v[k] for k in range(3)) for r in range(3))
def hex2rgb(h): h = h.lstrip('#'); return tuple(int(h[i:i + 2], 16) / 255 for i in (0, 2, 4))
def lin(c): return tuple(x / 12.92 if x <= 0.04045 else ((x + 0.055) / 1.055) ** 2.4 for x in c)
def srgb(l): return tuple(x * 12.92 if x <= 0.0031308 else 1.055 * x ** (1 / 2.4) - 0.055 for x in (min(1.0, max(0.0, y)) for y in l))
def lum(c): l = lin(c); return 0.2126 * l[0] + 0.7152 * l[1] + 0.0722 * l[2]
def cr(a, b): la, lb = lum(a), lum(b); return (max(la, lb) + .05) / (min(la, lb) + .05)
def mix(a, b, t): return tuple(x * (1 - t) + y * t for x, y in zip(a, b))  # im sRGB-Raum, wie color-mix(in srgb)
def lab(c):
    xyz = [v / w for v, w in zip(mal(XYZ, lin(c)), WEISSPUNKT)]
    f = [v ** (1 / 3) if v > 0.008856 else 7.787 * v + 16 / 116 for v in xyz]
    return (116 * f[1] - 16, 500 * (f[0] - f[1]), 200 * (f[1] - f[2]))
def sim(c, m): return srgb(mal(m, lin(c)))

GLAS_D = [('sattes Glas', hex2rgb('#0e1522')), ('Kapsel über hellem Nebel', hex2rgb('#26344f'))]
GLAS_H = [('sattes Glas', hex2rgb('#f3eefa')), ('Kapsel über Pfirsich/Flieder', hex2rgb('#ddd4e8'))]
NACHT = hex2rgb('#060a12'); WEISS = hex2rgb('#ffffff')

def platz(i, n):
    """wie server/projekte.mjs: (bahn, winkel in Grad)"""
    if n <= 5: return 0, -90 + 360 * i / n
    b, j = divmod(i, 10)
    slot = 2 * j if j < 5 else 2 * (j - 5) + 1
    return b, -90 + (18 if b % 2 else 0) + 36 * slot

def nachbarn(n):
    pos = [platz(i, n) for i in range(n)]; paare = set()
    for b in set(p[0] for p in pos):
        ids = sorted([i for i in range(n) if pos[i][0] == b], key=lambda i: pos[i][1] % 360)
        if len(ids) > 1:
            for k in range(len(ids)): paare.add(tuple(sorted((ids[k], ids[(k + 1) % len(ids)]))))
    for i in range(n):  # äußere Bahn: die zwei nächsten Plätze der inneren Bahn sind Nachbarn im Bild
        if pos[i][0] == 0: continue
        inn = [j for j in range(n) if pos[j][0] == pos[i][0] - 1]
        inn.sort(key=lambda j: abs(((pos[j][1] - pos[i][1] + 180) % 360) - 180))
        for j in inn[:2]: paare.add(tuple(sorted((i, j))))
    return paare

SEH = [('normal', None)] + [(k, v) for k, v in MAT.items()]

def dE(a, b, m):
    x, y = (a, b) if m is None else (sim(a, m), sim(b, m))
    return math.dist(lab(x), lab(y))

def main():
    args = [a for a in sys.argv[1:] if not a.startswith('--')]
    with open(args[0] if args else SATZ_STANDARD, encoding='utf8') as f: satz = json.load(f)
    eintraege = satz['satz']
    if '--ordnen' in sys.argv:
        # Reihenfolge suchen: Abstände je Paar und Sehweise einmal rechnen, dann nur noch nachschlagen
        korper = [hex2rgb(e['farbe'][2]) for e in eintraege]; K = len(korper)
        D = [[min(dE(korper[a], korper[b], m) for _, m in SEH) if a != b else 1e9 for b in range(K)] for a in range(K)]
        paare = [nachbarn(n) for n in range(2, 21)]
        fest = int(next((a.split('=')[1] for a in sys.argv if a.startswith('--fest=')), '1'))  # so viele Einträge vorn bleiben, wie sie sind
        def w(order): return min(D[order[i % K]][order[j % K]] for P in paare for i, j in P)
        best = list(range(K)); bw = w(best); cur, cw = best[:], bw; random.seed(3)
        for step in range(60000):
            a, b = random.sample(range(fest, K), 2); cand = cur[:]; cand[a], cand[b] = cand[b], cand[a]
            ww = w(cand); T = max(.05, 2 * (1 - step / 60000))
            if ww > cw or random.random() < math.exp((ww - cw) / T): cur, cw = cand, ww
            if cw > bw: best, bw = cur[:], cw
        print('beste Reihenfolge', [eintraege[k]['name'] for k in best], round(bw, 1))
        return 0
    out = ['| Nr. | Name | dunkel | hell | Körper | dunkel auf Glas (satt · ungünstig) | hell auf Glas (satt · ungünstig) | Zeichen in Marke dunkel · hell |', '|---|---|---|---|---|---|---|---|']
    ok = True
    for k, e in enumerate(eintraege):
        d, h, kp = (hex2rgb(x) for x in e['farbe'])
        cd = [cr(d, g) for _, g in GLAS_D]; ch = [cr(h, g) for _, g in GLAS_H]
        md = cr(d, mix(NACHT, kp, .42)); mh = cr(h, mix(WEISS, kp, .26))
        if min(cd + ch + [md, mh]) < 4.5: ok = False
        f = lambda v: f'{v:.1f}' + ('' if v >= 4.5 else ' **unter 4,5**')
        out.append(f"| {k + 1} | {e['name']} | `{e['farbe'][0]}` | `{e['farbe'][1]}` | `{e['farbe'][2]}` | {f(cd[0])} · {f(cd[1])} | {f(ch[0])} · {f(ch[1])} | {f(md)} · {f(mh)} |")
    korper = [hex2rgb(e['farbe'][2]) for e in eintraege]
    out += ['', 'Nachbarn auf der Bahn (Körpertöne), kleinster Abstand CIE76 ΔE je Sehweise, über 2 bis 20 Projekte (Platzregel D1j):', '',
            '| Sehweise | kleinster ΔE | bei Menge | Paar |', '|---|---|---|---|']
    for name, m in SEH:
        worst = (1e9, None)
        for n in range(2, 21):
            for i, j in nachbarn(n):
                dd = dE(korper[i % len(korper)], korper[j % len(korper)], m)
                if dd < worst[0]: worst = (dd, (n, eintraege[i % len(korper)]['name'], eintraege[j % len(korper)]['name']))
        out.append(f'| {name} | {worst[0]:.1f} | {worst[1][0]} | {worst[1][1]} / {worst[1][2]} |')
    # alle Paare (nicht nur Nachbarn) zur Einordnung
    allw = (1e9, None)
    for i in range(len(korper)):
        for j in range(i + 1, len(korper)):
            for name, m in SEH:
                dd = dE(korper[i], korper[j], m)
                if dd < allw[0]: allw = (dd, (eintraege[i]['name'], eintraege[j]['name'], name))
    out.append('')
    out.append(f'Zur Einordnung: kleinster Abstand über ALLE Paare des Satzes (auch Nicht-Nachbarn): ΔE {round(allw[0], 1)} ({allw[1][0]} / {allw[1][1]}, {allw[1][2]}).')
    out.append(f"Kontrast: {'alle Werte ≥ 4,5 : 1' if ok else 'mindestens ein Wert unter 4,5 : 1'}.")
    txt = '\n'.join(out); print(txt)
    if len(args) > 1:
        with open(args[1], 'w', encoding='utf8') as f: f.write(txt + '\n')
    return 0 if ok else 1

if __name__ == '__main__':
    sys.exit(main())
