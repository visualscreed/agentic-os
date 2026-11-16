# Spracheingabe des Cockpits (Aufgabe 14): rohe Tondaten (16 kHz, mono, float32 von ffmpeg) → Text auf stdout, sonst nichts.
# Aufruf nur über server/sprache.mjs: <python> -I whisper.py <roh.f32> <modell> <woerter>
#   modell:  Name (z. B. „small“, aus dem Hugging-Face-Cache; HF_HUB_OFFLINE=1, kein Download) oder Pfad zu einem Modellordner
#   woerter: Wortliste mit Komma (Projektnamen, „HQ“, Wörter aus der Konfiguration) als initial_prompt, damit Namen richtig ankommen
# Kein Netz, keine Dateien außer der Eingabe; Fehler gehen nur als Ausgang ≠ 0 zurück (Meldungen nach stderr, der Server liest sie nicht).
import sys

import numpy as np
from faster_whisper import WhisperModel


def main():
    if len(sys.argv) != 4:
        sys.exit(2)
    roh, modell, woerter = sys.argv[1], sys.argv[2], sys.argv[3]
    ton = np.fromfile(roh, dtype=np.float32)
    if ton.size == 0:
        sys.stdout.write('\n')
        return
    m = WhisperModel(modell, device='cpu', compute_type='int8', cpu_threads=2)
    # vad_filter: Stille und Rauschen ohne Sprache fallen weg (sonst „hört“ Whisper dort Wörter)
    teile, _ = m.transcribe(ton, language='de', initial_prompt=woerter or None, vad_filter=True)
    text = ' '.join(t.text.strip() for t in teile).strip()
    sys.stdout.reconfigure(encoding='utf-8')
    sys.stdout.write(text + '\n')


if __name__ == '__main__':
    main()
