#!/usr/bin/env python3
"""
Carga a Project360 el plan semanal de contenido (CSV de la Content Manager).

    python3 cargar_plan.py <archivo.csv> [--seco]

- Lee el CSV (titulo, formato, fecha_publicacion, guion, caption y, si vienen,
  fecha_grabacion y fecha_edicion) y manda cada fila a POST /api/v1/content.
- Idempotente: cada pieza lleva external_id = "<nombre del archivo>::<titulo>",
  así que correrlo dos veces con el mismo archivo NO duplica nada.
- La API deja todo "Sin empezar" y "pendiente": no aprueba, no programa ni
  publica. Eso sigue siendo de una persona en la app.
- --seco: muestra lo que mandaría, sin llave y sin red.

La llave NO va en este archivo ni se imprime nunca. Se lee del archivo
~/.config/project360/api-contenido.env (PROJECT360_API_KEY=...), que crea la
founder; la ruta se puede cambiar con la variable PROJECT360_API_KEY_FILE.
El cliente se fija con PROJECT360_CLIENT_ID (por defecto, Marca Personal).
"""
import csv, json, os, sys, unicodedata, urllib.request, urllib.error
from pathlib import Path

BASE = os.environ.get('PROJECT360_API_URL', 'https://project360-pearl.vercel.app/api/v1')
CLIENTE = os.environ.get('PROJECT360_CLIENT_ID', 'b21168c8-4c65-4677-bd6b-29865c4f7e3f')  # Marisol Ochoa | Marca Personal
ARCHIVO_LLAVE = Path(os.environ.get('PROJECT360_API_KEY_FILE', '~/.config/project360/api-contenido.env')).expanduser()

FORMATOS = {'reel': 'reel', 'reels': 'reel', 'post': 'post', 'story': 'story', 'stories': 'story', 'historia': 'story',
            'video': 'video', 'carrusel': 'carousel', 'carousel': 'carousel', 'short': 'short', 'shorts': 'short'}

def norm(s):
    return ''.join(c for c in unicodedata.normalize('NFD', s or '') if unicodedata.category(c) != 'Mn').lower().replace('_', '').replace(' ', '')

def leer_llave():
    if not ARCHIVO_LLAVE.exists():
        sys.exit(f'Falta el archivo de la llave: {ARCHIVO_LLAVE}. La founder lo crea una vez (ver CARGA-PROJECT360.md).')
    for linea in ARCHIVO_LLAVE.read_text().splitlines():
        if linea.strip().startswith('PROJECT360_API_KEY='):
            return linea.split('=', 1)[1].strip().strip('"').strip("'")
    sys.exit(f'{ARCHIVO_LLAVE} no tiene la línea PROJECT360_API_KEY=...')

def filas(ruta):
    with open(ruta, newline='', encoding='utf-8-sig') as f:
        for i, r in enumerate(csv.DictReader(f), start=2):
            r = {norm(k): (v or '').strip() for k, v in r.items() if k}
            yield i, r

def a_pieza(r, archivo):
    g = lambda *ks: next((r[k] for k in ks if r.get(k)), '')
    titulo = g('titulo', 'title')
    formato = FORMATOS.get(norm(g('formato', 'tipo', 'format')))
    if not titulo or not formato:
        return None, 'sin título o formato no reconocido'
    p = {'client_id': CLIENTE, 'titulo': titulo, 'formato': formato,
         'external_id': f'{Path(archivo).stem}::{titulo}'[:120]}
    for campo, ks in (('guion', ('guion', 'script')), ('caption', ('caption', 'copy')),
                      ('fecha_publicacion', ('fechapublicacion', 'fechadepublicacion')),
                      ('fecha_grabacion', ('fechagrabacion', 'fechadegrabacion')),
                      ('fecha_edicion', ('fechaedicion', 'fechadeedicion')),
                      ('notas_produccion', ('notasproduccion', 'notas'))):
        v = g(*ks)
        if v:
            p[campo] = v
    return p, None

def main():
    args = [a for a in sys.argv[1:] if not a.startswith('--')]
    seco = '--seco' in sys.argv
    if len(args) != 1:
        sys.exit(__doc__)
    archivo = args[0]
    if not Path(archivo).expanduser().is_file():
        sys.exit(f'No encuentro el archivo: {archivo}\nPon la ruta completa del CSV, por ejemplo:\n  python3 {sys.argv[0]} ~/Documents/GitHub/marisol_cerebro/marca-personal-contexto/contenido/planes/2026-12-29_project360.csv')
    archivo = str(Path(archivo).expanduser())
    llave = None if seco else leer_llave()
    creadas = existentes = 0
    errores = []
    for linea, r in filas(archivo):
        p, motivo = a_pieza(r, archivo)
        if not p:
            errores.append(f'línea {linea}: {motivo}')
            continue
        if seco:
            print(f'[seco] {p["titulo"]} · {p["formato"]} · pub {p.get("fecha_publicacion","-")} · grab {p.get("fecha_grabacion","-")} · edic {p.get("fecha_edicion","-")}')
            continue
        req = urllib.request.Request(f'{BASE}/content', data=json.dumps(p).encode(), method='POST',
                                     headers={'Authorization': f'Bearer {llave}', 'Content-Type': 'application/json'})
        try:
            with urllib.request.urlopen(req, timeout=30) as resp:
                cuerpo = json.load(resp)
                if cuerpo.get('data', {}).get('pieza', {}).get('ya_existia'):
                    existentes += 1
                else:
                    creadas += 1
        except urllib.error.HTTPError as e:
            try:
                msg = json.load(e).get('error', {}).get('message', '')
            except Exception:
                msg = ''
            errores.append(f'línea {linea} ({p["titulo"]}): HTTP {e.code} {msg}')
        except urllib.error.URLError as e:
            errores.append(f'línea {linea} ({p["titulo"]}): sin conexión ({e.reason})')
    if not seco:
        print(f'Creadas: {creadas} · ya existían: {existentes} · con error: {len(errores)}')
    for e in errores:
        print('  ✗', e)
    sys.exit(1 if errores else 0)

if __name__ == '__main__':
    main()
