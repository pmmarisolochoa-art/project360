#!/bin/zsh
# Instala (o actualiza) la tarea diaria de transcripción de hooks — 9:00 a. m.
set -e
D="$HOME/.local/share/project360"; mkdir -p "$D"
cp "$(dirname "$0")/transcribir_hooks.py" "$(dirname "$0")/transcribir_hooks_diario.sh" "$D/"
chmod 755 "$D/transcribir_hooks_diario.sh"
P="$HOME/Library/LaunchAgents/com.project360.transcribir-hooks.plist"
cat > "$P" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>com.project360.transcribir-hooks</string>
  <key>ProgramArguments</key><array><string>/bin/zsh</string><string>$D/transcribir_hooks_diario.sh</string></array>
  <key>StartCalendarInterval</key><dict><key>Hour</key><integer>9</integer><key>Minute</key><integer>0</integer></dict>
  <key>StandardOutPath</key><string>$HOME/Library/Logs/project360-transcribir-hooks.log</string>
  <key>StandardErrorPath</key><string>$HOME/Library/Logs/project360-transcribir-hooks.log</string>
</dict>
</plist>
PLIST
launchctl bootout gui/$(id -u)/com.project360.transcribir-hooks 2>/dev/null || true
launchctl bootstrap gui/$(id -u) "$P"
echo "Tarea instalada: todos los días 9:00 a. m."
