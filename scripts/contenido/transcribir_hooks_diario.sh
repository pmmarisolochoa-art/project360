#!/bin/zsh
# Tarea diaria (launchd: ~/Library/LaunchAgents/com.project360.transcribir-hooks.plist).
# Transcribe con Whisper local el hook de los reels nuevos de todos los clientes
# con Instagram conectado. Corre en el Mac porque Vercel no tiene Whisper.
#
# OJO: launchd NO puede leer ~/Desktop (privacidad de macOS), así que la tarea
# corre una COPIA instalada en ~/.local/share/project360/. Tras cambiar el
# script en el repo, reinstalar con:  scripts/contenido/instalar_tarea_hooks.sh
# Log: ~/Library/Logs/project360-transcribir-hooks.log
export PATH="/opt/homebrew/bin:/usr/bin:/bin:/usr/sbin:/sbin"
set -a; source "$HOME/.config/project360/supabase.env"; set +a
echo "=== $(date '+%Y-%m-%d %H:%M') ==="
/usr/bin/python3 "$HOME/.local/share/project360/transcribir_hooks.py"
echo "=== fin (código $?) ==="
