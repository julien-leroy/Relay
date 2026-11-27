'use strict';
// Scripts d'installation du « clic droit → Passer le Relay », générés pour un appareil donné.
// Chaque script contient l'adresse du serveur et le jeton de l'appareil qui l'a téléchargé.

const crypto = require('crypto');

const shq = (s) => `'${String(s).replace(/'/g, `'\\''`)}'`; // guillemets simples pour bash
const psq = (s) => `'${String(s).replace(/'/g, "''")}'`;   // guillemets simples pour PowerShell
const xml = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

// ---------- Envoi en ligne de commande (macOS et Linux) ----------
function unixSender({ server, token, os }) {
  const notify = os === 'macos'
    ? `notify() { osascript -e "display notification \\"$1\\" with title \\"Relay\\"" >/dev/null 2>&1; }`
    : `notify() { command -v notify-send >/dev/null 2>&1 && notify-send -i document-send "Relay" "$1"; }`;
  const zipDir = os === 'macos'
    ? `ditto -c -k --sequesterRsrc --keepParent "$1" "$2"`
    : `if command -v zip >/dev/null 2>&1; then (cd "$(dirname "$1")" && zip -qry "$2" "$(basename "$1")"); else python3 -c 'import shutil,sys,os; p=os.path.abspath(sys.argv[1]); shutil.make_archive(sys.argv[2][:-4], "zip", os.path.dirname(p), os.path.basename(p))' "$1" "$2"; fi`;
  return `#!/bin/bash
# Relay — envoie des fichiers, dossiers ou du texte vers les machines cochées dans Relay (ou à tous).
#   relay-send fichier1 dossier2 …
#   echo "texte" | relay-send --text
SERVER=${shq(server)}
TOKEN=${shq(token)}
CURL_OPTS=()   # certificat interne de Caddy non reconnu par curl ? ajoute : CURL_OPTS=(--insecure)

${notify}
zip_dir() { ${zipDir}; }
post() { curl -sS -f "\${CURL_OPTS[@]}" -H "X-Relay-Token: $TOKEN" --form-string targets=default "$@" "$SERVER/api/items" >/dev/null; }

if [ "$1" = "--text" ]; then
  text="$(cat)"
  [ -z "$text" ] && exit 0
  if post --form-string "text=$text"; then notify "Texte passé au Relay"; else notify "Échec de l'envoi"; exit 1; fi
  exit 0
fi

ok=0; ko=0
for p in "$@"; do
  tmp="$(mktemp -d)"
  if [ -d "$p" ]; then
    name="$(basename "$p").zip"
    zip_dir "$p" "$tmp/f.zip" && post --form-string folder=1 -F "file=@$tmp/f.zip;filename=\\"\${name//\\"/_}\\"" && ok=$((ok+1)) || ko=$((ko+1))
  elif [ -f "$p" ]; then
    name="$(basename "$p")"
    ln -s "$(cd "$(dirname "$p")" && pwd)/$name" "$tmp/f"
    post -F "file=@$tmp/f;filename=\\"\${name//\\"/_}\\"" && ok=$((ok+1)) || ko=$((ko+1))
  fi
  rm -rf "$tmp"
done

if [ "$ko" -gt 0 ]; then notify "Échec de l'envoi de $ko élément(s)"; exit 1; fi
[ "$ok" -gt 0 ] && notify "$ok élément(s) passé(s) au Relay"
exit 0
`;
}

// ---------- macOS : Actions rapides du Finder ----------
function workflowPlist({ command, inputMethod, input, app }) {
  const u = () => crypto.randomUUID().toUpperCase();
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
	<key>AMApplicationBuild</key><string>523</string>
	<key>AMApplicationVersion</key><string>2.10</string>
	<key>AMDocumentVersion</key><string>2</string>
	<key>actions</key>
	<array>
		<dict>
			<key>action</key>
			<dict>
				<key>AMAccepts</key>
				<dict>
					<key>Container</key><string>List</string>
					<key>Optional</key><true/>
					<key>Types</key><array><string>com.apple.cocoa.string</string></array>
				</dict>
				<key>AMActionVersion</key><string>2.0.3</string>
				<key>AMApplication</key><array><string>Automator</string></array>
				<key>AMParameterProperties</key>
				<dict>
					<key>COMMAND_STRING</key><dict/>
					<key>CheckedForUserDefaultShell</key><dict/>
					<key>inputMethod</key><dict/>
					<key>shell</key><dict/>
					<key>source</key><dict/>
				</dict>
				<key>AMProvides</key>
				<dict>
					<key>Container</key><string>List</string>
					<key>Types</key><array><string>com.apple.cocoa.string</string></array>
				</dict>
				<key>ActionBundlePath</key><string>/System/Library/Automator/Run Shell Script.action</string>
				<key>ActionName</key><string>Run Shell Script</string>
				<key>ActionParameters</key>
				<dict>
					<key>COMMAND_STRING</key><string>${xml(command)}</string>
					<key>CheckedForUserDefaultShell</key><true/>
					<key>inputMethod</key><integer>${inputMethod}</integer>
					<key>shell</key><string>/bin/bash</string>
					<key>source</key><string></string>
				</dict>
				<key>BundleIdentifier</key><string>com.apple.RunShellScript</string>
				<key>CFBundleVersion</key><string>2.0.3</string>
				<key>CanShowSelectedItemsWhenRun</key><false/>
				<key>CanShowWhenRun</key><true/>
				<key>Category</key><array><string>AMCategoryUtilities</string></array>
				<key>Class Name</key><string>RunShellScriptAction</string>
				<key>InputUUID</key><string>${u()}</string>
				<key>Keywords</key><array><string>Shell</string><string>Script</string></array>
				<key>OutputUUID</key><string>${u()}</string>
				<key>UUID</key><string>${u()}</string>
				<key>UnlocalizedApplications</key><array><string>Automator</string></array>
				<key>arguments</key>
				<dict>
					<key>0</key><dict><key>default value</key><integer>0</integer><key>name</key><string>inputMethod</string><key>required</key><string>0</string><key>type</key><string>0</string><key>uuid</key><string>0</string></dict>
					<key>1</key><dict><key>default value</key><false/><key>name</key><string>CheckedForUserDefaultShell</string><key>required</key><string>0</string><key>type</key><string>0</string><key>uuid</key><string>1</string></dict>
					<key>2</key><dict><key>default value</key><string></string><key>name</key><string>source</string><key>required</key><string>0</string><key>type</key><string>0</string><key>uuid</key><string>2</string></dict>
					<key>3</key><dict><key>default value</key><string></string><key>name</key><string>COMMAND_STRING</string><key>required</key><string>0</string><key>type</key><string>0</string><key>uuid</key><string>3</string></dict>
					<key>4</key><dict><key>default value</key><string>/bin/sh</string><key>name</key><string>shell</string><key>required</key><string>0</string><key>type</key><string>0</string><key>uuid</key><string>4</string></dict>
				</dict>
				<key>isViewVisible</key><integer>1</integer>
				<key>location</key><string>309.000000:253.000000</string>
				<key>nibPath</key><string>/System/Library/Automator/Run Shell Script.action/Contents/Resources/Base.lproj/main.nib</string>
			</dict>
			<key>isViewVisible</key><integer>1</integer>
		</dict>
	</array>
	<key>connectors</key><dict/>
	<key>workflowMetaData</key>
	<dict>
		<key>applicationBundleIDsByPath</key><dict/>
		<key>applicationPaths</key><array/>
		<key>inputTypeIdentifier</key><string>${input}</string>
		<key>outputTypeIdentifier</key><string>com.apple.Automator.nothing</string>
		<key>presentationMode</key><integer>15</integer>
		<key>processesInput</key><integer>0</integer>
		${app ? `<key>serviceApplicationBundleID</key><string>com.apple.finder</string>
		<key>serviceApplicationPath</key><string>/System/Library/CoreServices/Finder.app</string>` : ''}
		<key>serviceInputTypeIdentifier</key><string>${input}</string>
		<key>serviceOutputTypeIdentifier</key><string>com.apple.Automator.nothing</string>
		<key>serviceProcessesInput</key><integer>0</integer>
		<key>systemImageName</key><string>NSActionTemplate</string>
		<key>useAutomaticInputType</key><integer>0</integer>
		<key>workflowTypeIdentifier</key><string>com.apple.Automator.servicesMenu</string>
	</dict>
</dict>
</plist>
`;
}

function workflowInfo({ title, files }) {
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
	<key>NSServices</key>
	<array>
		<dict>
			<key>NSBackgroundColorName</key><string>background</string>
			<key>NSIconName</key><string>NSActionTemplate</string>
			<key>NSMenuItem</key><dict><key>default</key><string>${xml(title)}</string></dict>
			<key>NSMessage</key><string>runWorkflowAsService</string>
			${files
    ? '<key>NSRequiredContext</key><dict><key>NSApplicationIdentifier</key><string>com.apple.finder</string></dict>\n\t\t\t<key>NSSendFileTypes</key><array><string>public.item</string></array>'
    : '<key>NSSendTypes</key><array><string>public.utf8-plain-text</string></array>'}
		</dict>
	</array>
</dict>
</plist>
`;
}

function macos(ctx) {
  const files = { command: '"$HOME/.relay/relay-send" "$@"', inputMethod: 1, input: 'com.apple.Automator.fileSystemObject', app: true };
  const text = { command: '"$HOME/.relay/relay-send" --text', inputMethod: 0, input: 'com.apple.Automator.text', app: false };
  const wf = (name, def, isFiles) => `
mkdir -p "$SERVICES/${name}.workflow/Contents"
cat > "$SERVICES/${name}.workflow/Contents/Info.plist" <<'RELAY_EOF'
${workflowInfo({ title: name, files: isFiles })}RELAY_EOF
cat > "$SERVICES/${name}.workflow/Contents/document.wflow" <<'RELAY_EOF'
${workflowPlist(def)}RELAY_EOF`;
  return {
    filename: 'install-relay-macos.sh',
    content: `#!/bin/bash
# Relay — installe « Passer le Relay » dans le clic droit du Finder (et pour le texte sélectionné).
# Lancer :   bash ~/Downloads/install-relay-macos.sh
# Retirer :  bash ~/Downloads/install-relay-macos.sh --uninstall
# Appareil : ${ctx.device}
set -e
SERVICES="$HOME/Library/Services"

if [ "$1" = "--uninstall" ]; then
  rm -rf "$SERVICES/Passer le Relay.workflow" "$SERVICES/Passer le texte au Relay.workflow" "$HOME/.relay"
  /System/Library/CoreServices/pbs -flush 2>/dev/null || true
  echo "Relay retiré du clic droit."
  exit 0
fi

mkdir -p "$HOME/.relay" "$SERVICES"
cat > "$HOME/.relay/relay-send" <<'RELAY_EOF'
${unixSender({ ...ctx, os: 'macos' })}RELAY_EOF
chmod +x "$HOME/.relay/relay-send"
${wf('Passer le Relay', files, true)}
${wf('Passer le texte au Relay', text, false)}

/System/Library/CoreServices/pbs -flush 2>/dev/null || true
echo ""
echo "C'est installé."
echo "  • Finder : clic droit sur un fichier ou un dossier → Actions rapides → Passer le Relay"
echo "  • Texte sélectionné dans une appli : clic droit → Services → Passer le texte au Relay"
echo "Si l'entrée n'apparaît pas : Réglages Système → Général → Éléments de connexion et extensions → Finder,"
echo "et coche « Passer le Relay ». Un raccourci clavier se règle dans Clavier → Raccourcis → Services."
`
  };
}

// ---------- Windows : menu contextuel de l'Explorateur et « Envoyer vers » ----------
function windows({ server, token, device }) {
  const sender = `param([Parameter(ValueFromRemainingArguments = $true)][string[]]$Paths)
# Relay — envoie des fichiers ou des dossiers vers les machines cochées dans Relay (ou à tous).
$Server = ${psq(server)}
$Token = ${psq(token)}
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
Add-Type -AssemblyName System.Net.Http
Add-Type -AssemblyName System.IO.Compression.FileSystem
$client = New-Object System.Net.Http.HttpClient
$client.Timeout = [TimeSpan]::FromHours(6)
$client.DefaultRequestHeaders.Add('X-Relay-Token', $Token)
$ok = 0; $ko = 0
foreach ($p in $Paths) {
  if (-not $p) { continue }
  $tmp = $null; $stream = $null
  try {
    $item = Get-Item -LiteralPath $p
    $folder = '0'; $file = $item.FullName
    if ($item.PSIsContainer) {
      $tmp = Join-Path $env:TEMP ('relay-' + [guid]::NewGuid())
      New-Item -ItemType Directory -Path $tmp | Out-Null
      $file = Join-Path $tmp ($item.Name + '.zip')
      [System.IO.Compression.ZipFile]::CreateFromDirectory($item.FullName, $file, [System.IO.Compression.CompressionLevel]::Fastest, $true)
      $folder = '1'
    }
    $form = New-Object System.Net.Http.MultipartFormDataContent
    $form.Add((New-Object System.Net.Http.StringContent('default')), 'targets')
    $form.Add((New-Object System.Net.Http.StringContent($folder)), 'folder')
    $stream = [System.IO.File]::OpenRead($file)
    $part = New-Object System.Net.Http.StreamContent($stream)
    $part.Headers.ContentType = [System.Net.Http.Headers.MediaTypeHeaderValue]::Parse('application/octet-stream')
    $form.Add($part, 'file', [System.IO.Path]::GetFileName($file))
    $res = $client.PostAsync("$Server/api/items", $form).Result
    if ($res.IsSuccessStatusCode) { $ok++ } else { $ko++ }
  } catch { $ko++ }
  finally {
    if ($stream) { $stream.Dispose() }
    if ($tmp) { Remove-Item -Recurse -Force -LiteralPath $tmp -ErrorAction SilentlyContinue }
  }
}
$ws = New-Object -ComObject WScript.Shell
if ($ko -gt 0) { $ws.Popup("Échec de l'envoi de $ko élément(s). Relay est-il joignable ?", 5, 'Relay', 48) | Out-Null }
elseif ($ok -gt 0) { $ws.Popup("$ok élément(s) passé(s) au Relay.", 2, 'Relay', 64) | Out-Null }
`;
  // Lanceur VBScript : évite l'apparition d'une fenêtre PowerShell.
  const launcher = `Set sh = CreateObject("WScript.Shell")
dir = CreateObject("Scripting.FileSystemObject").GetParentFolderName(WScript.ScriptFullName)
cmd = "powershell.exe -NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File """ & dir & "\\relay-send.ps1"""
For Each a In WScript.Arguments
  cmd = cmd & " """ & a & """"
Next
sh.Run cmd, 0, False
`;
  return {
    filename: 'install-relay-windows.ps1',
    content: '\ufeff' + `# Relay — ajoute « Passer le Relay » au clic droit de l'Explorateur et au menu « Envoyer vers ».
# Lancer dans PowerShell :
#   powershell -ExecutionPolicy Bypass -File "$HOME\\Downloads\\install-relay-windows.ps1"
# Retirer : même commande suivie de -Uninstall
# Appareil : ${device}
param([switch]$Uninstall)
$ErrorActionPreference = 'Stop'
$dir = Join-Path $env:LOCALAPPDATA 'Relay'
$keys = @('Software\\Classes\\*\\shell\\Relay', 'Software\\Classes\\Directory\\shell\\Relay')
$sendTo = Join-Path ([Environment]::GetFolderPath('SendTo')) 'Relay.lnk'

if ($Uninstall) {
  foreach ($k in $keys) { [Microsoft.Win32.Registry]::CurrentUser.DeleteSubKeyTree($k, $false) }
  Remove-Item -Force -ErrorAction SilentlyContinue $sendTo
  Remove-Item -Recurse -Force -ErrorAction SilentlyContinue $dir
  Write-Host 'Relay retiré du clic droit.'
  exit
}

New-Item -ItemType Directory -Force -Path $dir | Out-Null
Set-Content -LiteralPath (Join-Path $dir 'relay-send.ps1') -Encoding UTF8 -Value @'
${sender}'@
Set-Content -LiteralPath (Join-Path $dir 'relay-send.vbs') -Encoding ASCII -Value @'
${launcher}'@
try { Invoke-WebRequest -UseBasicParsing -Uri ${psq(server + '/icons/relay.ico')} -OutFile (Join-Path $dir 'relay.ico') } catch { }

$icon = Join-Path $dir 'relay.ico'
$command = 'wscript.exe "' + (Join-Path $dir 'relay-send.vbs') + '" "%1"'
foreach ($k in $keys) {
  $key = [Microsoft.Win32.Registry]::CurrentUser.CreateSubKey($k)
  $key.SetValue('', 'Passer le Relay')
  if (Test-Path $icon) { $key.SetValue('Icon', $icon) }
  $key.CreateSubKey('command').SetValue('', $command)
  $key.Close()
}

$ws = New-Object -ComObject WScript.Shell
$lnk = $ws.CreateShortcut($sendTo)
$lnk.TargetPath = 'wscript.exe'
$lnk.Arguments = '"' + (Join-Path $dir 'relay-send.vbs') + '"'
if (Test-Path $icon) { $lnk.IconLocation = $icon }
$lnk.Save()

Write-Host ''
Write-Host "C'est installé."
Write-Host "  - Clic droit sur un fichier ou un dossier -> Passer le Relay"
Write-Host "    (Windows 11 : dans « Afficher plus d'options »)"
Write-Host "  - Plusieurs fichiers d'un coup : clic droit -> Envoyer vers -> Relay"
`
  };
}

// ---------- Linux : Nautilus (GNOME), Nemo (Cinnamon), Caja (MATE), Dolphin (KDE) ----------
function linux(ctx) {
  return {
    filename: 'install-relay-linux.sh',
    content: `#!/bin/bash
# Relay — ajoute « Passer le Relay » au clic droit des gestionnaires de fichiers.
# Lancer :   bash ~/Téléchargements/install-relay-linux.sh
# Retirer :  bash ~/Téléchargements/install-relay-linux.sh --uninstall
# Appareil : ${ctx.device}
set -e
BIN="$HOME/.local/bin/relay-send"
NAUTILUS="$HOME/.local/share/nautilus/scripts/Passer le Relay"
CAJA="$HOME/.config/caja/scripts/Passer le Relay"
NEMO="$HOME/.local/share/nemo/actions/relay.nemo_action"
DOLPHIN5="$HOME/.local/share/kservices5/ServiceMenus/relay.desktop"
DOLPHIN6="$HOME/.local/share/kio/servicemenus/relay.desktop"

if [ "$1" = "--uninstall" ]; then
  rm -f "$BIN" "$NAUTILUS" "$CAJA" "$NEMO" "$DOLPHIN5" "$DOLPHIN6"
  echo "Relay retiré du clic droit."
  exit 0
fi

command -v curl >/dev/null 2>&1 || { echo "curl est requis : sudo apt install curl"; exit 1; }
mkdir -p "$(dirname "$BIN")"
cat > "$BIN" <<'RELAY_EOF'
${unixSender({ ...ctx, os: 'linux' })}RELAY_EOF
chmod +x "$BIN"

mkdir -p "$(dirname "$NAUTILUS")" "$(dirname "$CAJA")"
printf '#!/bin/bash\\nexec "%s" "$@"\\n' "$BIN" > "$NAUTILUS"; chmod +x "$NAUTILUS"
cp "$NAUTILUS" "$CAJA"

mkdir -p "$(dirname "$NEMO")"
cat > "$NEMO" <<EOF
[Nemo Action]
Name=Passer le Relay
Comment=Envoyer avec Relay
Exec=$BIN %F
Icon-Name=document-send
Selection=notnone
Extensions=any;
EOF

for f in "$DOLPHIN5" "$DOLPHIN6"; do
  mkdir -p "$(dirname "$f")"
  cat > "$f" <<EOF
[Desktop Entry]
Type=Service
X-KDE-ServiceTypes=KonqPopupMenu/Plugin
MimeType=all/all;
Actions=relay;
X-KDE-Priority=TopLevel

[Desktop Action relay]
Name=Passer le Relay
Icon=document-send
Exec=$BIN %F
EOF
  chmod +x "$f"
done

echo ""
echo "C'est installé."
echo "  • GNOME (Nautilus) : clic droit → Scripts → Passer le Relay"
echo "  • Cinnamon (Nemo), MATE (Caja), KDE (Dolphin) : clic droit → Passer le Relay"
echo "  • Thunar : Édition → Configurer les actions personnalisées → commande : $BIN %F"
echo "  • En terminal : relay-send fichier   ou   echo 'texte' | relay-send --text"
`
  };
}

function build(os, ctx) {
  if (os === 'macos') return macos(ctx);
  if (os === 'windows') return windows(ctx);
  return linux(ctx);
}

module.exports = { build };
