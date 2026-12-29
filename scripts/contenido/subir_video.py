#!/usr/bin/env python3
"""
Sube a Project360 el VIDEO FINAL de una pieza ya cargada, con su caption y la
hora de publicación (hora de Bogotá). La pieza queda PENDIENTE de aprobación:
no se publica hasta que Marisol la apruebe en la app.

    python3 subir_video.py <external_id> <video.mp4> "<AAAA-MM-DD HH:MM>" <caption.txt | --caption "texto"> [--seco]

- external_id: el que tiene la pieza en Project360 (por ejemplo
  "2026-12-29_guiones-v2_project360::Escuchar o consejo (R03)").
- Video MP4 o MOV de hasta 50 MB.
- La hora se entiende en Bogotá: "2026-12-30 19:00" = 7:00 p. m. de Colombia.
- --seco: revisa el archivo y los datos sin llave ni red.

La llave se lee de ~/.config/project360/api-contenido.env (la misma de la carga
del plan) y nunca se imprime. Necesita el permiso "Crear piezas de contenido".
"""
import json, os, sys, urllib.request, urllib.error
from pathlib import Path

BASE = os.environ.get('PROJECT360_API_URL', 'https://project360-pearl.vercel.app/api/v1')
CLIENTE = os.environ.get('PROJECT360_CLIENT_ID', 'b21168c8-4c65-4677-bd6b-29865c4f7e3f')  # Marisol Ochoa | Marca Personal
ARCHIVO_LLAVE = Path(os.environ.get('PROJECT360_API_KEY_FILE', '~/.config/project360/api-contenido.env')).expanduser()
MAX = 50 * 1024 * 1024
TIPOS = {'.mp4': 'video/mp4', '.mov': 'video/quicktime'}

def llave():
    if not ARCHIVO_LLAVE.exists():
        sys.exit(f'Falta el archivo de la llave: {ARCHIVO_LLAVE}.')
    for l in ARCHIVO_LLAVE.read_text().splitlines():
        if l.strip().startswith('PROJECT360_API_KEY='):
            return l.split('=', 1)[1].strip().strip('"').strip("'")
    sys.exit(f'{ARCHIVO_LLAVE} no tiene la línea PROJECT360_API_KEY=...')

def pedir(k, cuerpo):
    req = urllib.request.Request(f'{BASE}/content/video', data=json.dumps(cuerpo).encode(), method='POST',
                                 headers={'Authorization': f'Bearer {k}', 'Content-Type': 'application/json'})
    try:
        with urllib.request.urlopen(req, timeout=60) as r:
            return json.load(r)['data']
    except urllib.error.HTTPError as e:
        try: msg = json.load(e).get('error', {}).get('message', '')
        except Exception: msg = ''
        sys.exit(f'✗ HTTP {e.code}: {msg}')

def main():
    a = [x for x in sys.argv[1:] if x != '--seco']
    seco = '--seco' in sys.argv
    if '--caption' in a:
        i = a.index('--caption'); caption = a[i + 1]; del a[i:i + 2]
    elif len(a) == 4:
        caption = Path(a.pop()).expanduser().read_text(encoding='utf-8')
    else:
        sys.exit(__doc__)
    if len(a) != 3:
        sys.exit(__doc__)
    external_id, video, hora = a
    v = Path(video).expanduser()
    if not v.is_file(): sys.exit(f'No encuentro el video: {video}')
    tipo = TIPOS.get(v.suffix.lower())
    if not tipo: sys.exit('El video debe ser .mp4 o .mov.')
    tam = v.stat().st_size
    if tam > MAX: sys.exit(f'El video pesa {tam / 1048576:.1f} MB. El máximo es 50 MB: expórtalo más liviano.')
    caption = caption.strip()
    if not caption: sys.exit('Falta el caption.')
    if len(caption) > 2200: sys.exit(f'El caption tiene {len(caption)} caracteres; Instagram admite 2.200.')
    print(f'{external_id} · {v.name} ({tam / 1048576:.1f} MB) · sale {hora} (Bogotá) si Marisol lo aprueba')
    if seco: return
    k = llave()
    prep = pedir(k, {'paso': 'preparar', 'client_id': CLIENTE, 'external_id': external_id,
                     'nombre_archivo': v.name, 'tamano_bytes': tam, 'tipo': tipo})
    s = prep['subida']
    put = urllib.request.Request(s['url'], data=v.read_bytes(), method=s['metodo'], headers=s['cabeceras'])
    try:
        with urllib.request.urlopen(put, timeout=600): pass
    except urllib.error.HTTPError as e:
        sys.exit(f'✗ No se pudo subir el video (HTTP {e.code}).')
    r = pedir(k, {'paso': 'entregar', 'client_id': CLIENTE, 'external_id': external_id,
                  'ruta': s['ruta'], 'caption': caption, 'publicar_en': hora})
    print(f"✓ Entregado: «{r['pieza']['titulo']}». {r['aviso']}")

if __name__ == '__main__':
    main()
