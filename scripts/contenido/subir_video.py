#!/usr/bin/env python3
"""
Sube a Project360 el VIDEO FINAL de una pieza ya cargada, con su caption y la
hora de publicación (hora de Bogotá). La pieza queda PENDIENTE de aprobación:
no se publica hasta que Marisol la apruebe en la app.

    python3 subir_video.py <external_id> <video.mp4> "<AAAA-MM-DD HH:MM>" <caption.txt | --caption "texto"> [--portada portada.png] [--seco]

- external_id: el que tiene la pieza en Project360 (por ejemplo
  "2026-12-29_guiones-v2_project360::Escuchar o consejo (R03)").
- Video MP4 o MOV de hasta 50 MB.
- La hora se entiende en Bogotá: "2026-12-30 19:00" = 7:00 p. m. de Colombia.
- --portada: imagen PNG o JPG, idealmente 1080x1920 (9:16). Instagram solo
  acepta JPG de hasta 8 MB: un PNG se convierte solo. Sin portada, Instagram
  pone un cuadro cualquiera del video (la app lo avisa en rojo).
- --seco: revisa el archivo y los datos sin llave ni red.

La llave se lee de ~/.config/project360/api-contenido.env (la misma de la carga
del plan) y nunca se imprime. Necesita el permiso "Crear piezas de contenido".
"""
import json, os, subprocess, sys, tempfile, urllib.request, urllib.error
from pathlib import Path

BASE = os.environ.get('PROJECT360_API_URL', 'https://project360-pearl.vercel.app/api/v1')
CLIENTE = os.environ.get('PROJECT360_CLIENT_ID', 'b21168c8-4c65-4677-bd6b-29865c4f7e3f')  # Marisol Ochoa | Marca Personal
ARCHIVO_LLAVE = Path(os.environ.get('PROJECT360_API_KEY_FILE', '~/.config/project360/api-contenido.env')).expanduser()
MAX = 50 * 1024 * 1024
TIPOS = {'.mp4': 'video/mp4', '.mov': 'video/quicktime'}
MAX_PORTADA = 8 * 1024 * 1024


def medidas(img: Path):
    out = subprocess.run(['sips', '-g', 'pixelWidth', '-g', 'pixelHeight', str(img)], capture_output=True, text=True).stdout
    v = {l.split(':')[0].strip(): int(l.split(':')[1]) for l in out.splitlines()[1:] if ':' in l}
    return v.get('pixelWidth'), v.get('pixelHeight')


def preparar_portada(ruta: str) -> Path:
    """Devuelve un JPG listo para Instagram (convierte PNG; avisa si no es 9:16)."""
    img = Path(ruta).expanduser()
    if not img.is_file(): sys.exit(f'No encuentro la portada: {ruta}')
    ext = img.suffix.lower()
    if ext not in ('.png', '.jpg', '.jpeg'): sys.exit('La portada debe ser PNG o JPG.')
    if ext == '.png':
        jpg = Path(tempfile.mkdtemp()) / (img.stem + '.jpg')
        r = subprocess.run(['sips', '-s', 'format', 'jpeg', '-s', 'formatOptions', '90', str(img), '--out', str(jpg)], capture_output=True, text=True)
        if r.returncode != 0 or not jpg.exists(): sys.exit('No pude convertir la portada a JPG.')
        img = jpg
    w, h = medidas(img)
    if w and h and abs(w / h - 9 / 16) > 0.01:
        print(f'⚠ La portada mide {w}x{h}: no es 9:16. Instagram recorta el centro.')
    if img.stat().st_size > MAX_PORTADA: sys.exit('La portada pesa más de 8 MB (límite de Instagram).')
    return img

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
    portada = None
    if '--portada' in a:
        i = a.index('--portada'); portada = preparar_portada(a[i + 1]); del a[i:i + 2]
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
    print(f'  portada: {portada.name} ({portada.stat().st_size / 1048576:.2f} MB, JPG)' if portada else '  ⚠ sin portada: Instagram pondrá un cuadro del video')
    if seco: return
    k = llave()
    prep = pedir(k, {'paso': 'preparar', 'client_id': CLIENTE, 'external_id': external_id,
                     'nombre_archivo': v.name, 'tamano_bytes': tam, 'tipo': tipo,
                     **({'portada': {'tamano_bytes': portada.stat().st_size, 'tipo': 'image/jpeg'}} if portada else {})})
    s = prep['subida']
    put = urllib.request.Request(s['url'], data=v.read_bytes(), method=s['metodo'], headers=s['cabeceras'])
    try:
        with urllib.request.urlopen(put, timeout=600): pass
    except urllib.error.HTTPError as e:
        sys.exit(f'✗ No se pudo subir el video (HTTP {e.code}).')
    if portada:
        sp = prep['subida_portada']
        putp = urllib.request.Request(sp['url'], data=portada.read_bytes(), method=sp['metodo'], headers=sp['cabeceras'])
        try:
            with urllib.request.urlopen(putp, timeout=120): pass
        except urllib.error.HTTPError as e:
            sys.exit(f'✗ No se pudo subir la portada (HTTP {e.code}).')
    r = pedir(k, {'paso': 'entregar', 'client_id': CLIENTE, 'external_id': external_id,
                  'ruta': s['ruta'], 'caption': caption, 'publicar_en': hora,
                  **({'ruta_portada': prep['subida_portada']['ruta']} if portada else {})})
    print(f"✓ Entregado: «{r['pieza']['titulo']}». {r['aviso']}")

if __name__ == '__main__':
    main()
