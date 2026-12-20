#!/usr/bin/env python3
"""
Transcribe el HOOK real (primeros segundos) de los reels publicados de un
cliente y lo guarda en content_pieces.hook con hook_fuente='transcripcion'.

Uso: python3 scripts/contenido/transcribir_hooks.py [client_id …]  (sin id = todos los conectados)
Requiere: ffmpeg, whisper-cli (brew install whisper-cpp), modelo en
~/.cache/whisper-models/ggml-large-v3-turbo-q5_0.bin y SUPABASE_ACCESS_TOKEN
(en ~/.config/project360/supabase.env). Corre en el Mac: Vercel no tiene
Whisper. No pisa un hook escrito a mano o desde el guion.

Hook = lo que se dice en los primeros ~3.5 s, completado hasta el final de
esa frase (máx. 9 s), que es lo que decide si la persona se queda.
"""
import json, os, subprocess, sys, tempfile, urllib.request

MODELO = os.path.expanduser('~/.cache/whisper-models/ggml-large-v3-turbo-q5_0.bin')

PROYECTO = 'qkdjviputxubaksdgakg'

def sql(q):
    """Consulta por la Management API de Supabase (no depende de la carpeta del
    proyecto: la tarea de launchd no puede leer ~/Desktop por la privacidad de macOS)."""
    req = urllib.request.Request(
        f'https://api.supabase.com/v1/projects/{PROYECTO}/database/query',
        data=json.dumps({'query': q}).encode(),
        headers={'Authorization': 'Bearer ' + os.environ['SUPABASE_ACCESS_TOKEN'],
                 'Content-Type': 'application/json', 'User-Agent': 'project360-hooks'},
        method='POST')
    with urllib.request.urlopen(req, timeout=60) as r:
        out = json.loads(r.read() or b'[]')
    return out if isinstance(out, list) else out.get('rows', [])

def lit(s): return "'" + s.replace("'", "''") + "'"

def transcribir(url, tmp):
    mp4 = os.path.join(tmp, 'v.mp4'); wav = os.path.join(tmp, 'a.wav')
    urllib.request.urlretrieve(url, mp4)
    subprocess.run(['ffmpeg', '-y', '-loglevel', 'error', '-i', mp4, '-t', '10', '-ac', '1', '-ar', '16000', wav], check=True)
    subprocess.run(['whisper-cli', '-m', MODELO, '-l', 'es', '-oj', '-of', os.path.join(tmp, 't'), '-np', wav],
                   check=True, capture_output=True)
    segs = json.load(open(os.path.join(tmp, 't.json')))['transcription']
    partes = []
    for s in segs:
        ini = s['offsets']['from'] / 1000; fin = s['offsets']['to'] / 1000
        txt = s['text'].strip()
        if not txt or ini > 3.5: break
        partes.append(txt)
        if fin >= 3.5 and txt[-1:] in '.?!¿¡': break
        if fin > 9: break
    return ' '.join(partes).strip()

# Frases que Whisper "alucina" cuando solo hay música (medido el 20-dic-2026).
ALUCINACIONES = {'musica', 'gracias', 'suscribete al canal', 'subtitulos realizados por la comunidad de amara.org'}

def es_alucinacion(t):
    import unicodedata, re
    n = unicodedata.normalize('NFKD', t.lower())
    n = re.sub(r'[^a-z ]', '', ''.join(c for c in n if not unicodedata.combining(c))).strip()
    return n in ALUCINACIONES or len(n.split()) < 3

def main(client_id, dias=7):
    # Solo reels recientes sin hook real: los viejos ya se procesaron y una
    # pasada completa tarda ~7 min. Para reprocesar todo: TODOS=1 en el entorno.
    if os.environ.get('TODOS') == '1': dias = 36500
    piezas = sql(f"""select id, title, ig_media_url from content_pieces
        where client_id={lit(client_id)} and ig_media_url is not null and format in ('reel','video')
        and (hook is null or hook='' or hook_fuente='caption')
        and publish_date > now() - interval '{dias} days'""")
    print(f'{len(piezas)} reels por transcribir')
    for p in piezas:
        with tempfile.TemporaryDirectory() as tmp:
            try:
                hook = transcribir(p['ig_media_url'], tmp)
            except Exception as e:
                print('  ✗', p['title'][:40], e); continue
        if not hook or es_alucinacion(hook):
            # Sin voz al inicio (solo música/texto en pantalla): no hay hook hablado que medir.
            sql(f"update content_pieces set hook=null, hook_fuente=null where id={lit(p['id'])} and hook_fuente='transcripcion'")
            print('  · sin voz al inicio (música):', p['title'][:40]); continue
        sql(f"update content_pieces set hook={lit(hook)}, hook_fuente='transcripcion' where id={lit(p['id'])}")
        print('  ✓', p['title'][:35], '→', hook[:90])

if __name__ == '__main__':
    # Sin argumento: todos los clientes con Instagram conectado (lo que corre
    # la tarea diaria de launchd, scripts/contenido/transcribir_hooks_diario.sh).
    ids = sys.argv[1:] or [r['client_id'] for r in sql('select client_id from meta_instagram_connections')]
    for cid in ids:
        print(f'— cliente {cid}')
        main(cid)
