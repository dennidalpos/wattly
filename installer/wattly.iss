; Installatore di Wattly per Windows (Inno Setup 6.7). Lo compila il workflow .github/workflows/release.yml:
;   iscc /DAppVersion=1.1.0 installer\wattly.iss      (prima: node installer/prepara_pacchetto.mjs)
; Il programma va in %LOCALAPPDATA%\Programs\Wattly, senza diritti di amministratore.
; I dati stanno in %LOCALAPPDATA%\Wattly e l'installatore non li tocca mai, nemmeno alla disinstallazione.

#ifndef AppVersion
  #error Indicare la versione con /DAppVersion=x.y.z
#endif
#define Launcher "scripts\windows\avvia_installato.mjs"

[Setup]
AppId={{E47C1A52-6D0B-4C39-9E0F-5B7C3F2D8A61}
AppName=Wattly
AppVersion={#AppVersion}
AppVerName=Wattly {#AppVersion}
AppPublisher=Danny Perondi
AppPublisherURL=https://github.com/dennidalpos/wattly
AppSupportURL=https://github.com/dennidalpos/wattly
VersionInfoVersion={#AppVersion}
PrivilegesRequired=lowest
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
MinVersion=10.0
DefaultDirName={localappdata}\Programs\Wattly
DisableDirPage=yes
DefaultGroupName=Wattly
DisableProgramGroupPage=yes
; La chiusura ordinata la fa PrepareToInstall: Windows non deve forzarla
CloseApplications=no
OutputDir=out
OutputBaseFilename=Wattly-{#AppVersion}-Setup
SetupIconFile=out\app\wattly.ico
UninstallDisplayIcon={app}\wattly.ico
WizardStyle=modern
Compression=lzma2/max
SolidCompression=yes

[Languages]
Name: "it"; MessagesFile: "compiler:Languages\Italian.isl"
Name: "en"; MessagesFile: "compiler:Default.isl"

[CustomMessages]
it.AutoStart=Avvia Wattly quando accedo a Windows
en.AutoStart=Start Wattly when I sign in to Windows
it.CloseIcon=Chiudi Wattly
en.CloseIcon=Close Wattly
it.DataIcon=Dati di Wattly
en.DataIcon=Wattly data
it.NotClosed=Wattly è ancora acceso e non si è chiuso. Chiuderlo (menu Start, Chiudi Wattly) e riprovare.
en.NotClosed=Wattly is still running and did not close. Close it (Start menu, Close Wattly) and try again.

[Tasks]
Name: "desktopicon"; Description: "{cm:CreateDesktopIcon}"
Name: "autostart"; Description: "{cm:AutoStart}"; Flags: unchecked

[Dirs]
Name: "{localappdata}\Wattly"; Flags: uninsneveruninstall

[InstallDelete]
; Aggiornamento: via i file del programma precedente, che i nuovi non sostituirebbero tutti
Type: filesandordirs; Name: "{app}\server"; Check: IsUpgrade
Type: filesandordirs; Name: "{app}\web"; Check: IsUpgrade
Type: files; Name: "{userstartup}\Wattly.lnk"; Tasks: not autostart
Type: files; Name: "{userdesktop}\Wattly.lnk"; Tasks: not desktopicon

[Files]
Source: "out\app\*"; DestDir: "{app}"; Flags: ignoreversion recursesubdirs createallsubdirs

[Icons]
Name: "{group}\Wattly"; Filename: "{app}\node\node.exe"; Parameters: """{app}\{#Launcher}"""; WorkingDir: "{app}"; IconFilename: "{app}\wattly.ico"; Flags: runminimized
Name: "{group}\{cm:CloseIcon}"; Filename: "{app}\node\node.exe"; Parameters: """{app}\{#Launcher}"" --chiudi"; WorkingDir: "{app}"; IconFilename: "{app}\wattly.ico"; Flags: runminimized
Name: "{group}\{cm:DataIcon}"; Filename: "{localappdata}\Wattly"
Name: "{userdesktop}\Wattly"; Filename: "{app}\node\node.exe"; Parameters: """{app}\{#Launcher}"""; WorkingDir: "{app}"; IconFilename: "{app}\wattly.ico"; Flags: runminimized; Tasks: desktopicon
Name: "{userstartup}\Wattly"; Filename: "{app}\node\node.exe"; Parameters: """{app}\{#Launcher}"" --senza-browser"; WorkingDir: "{app}"; IconFilename: "{app}\wattly.ico"; Flags: runminimized; Tasks: autostart

[Run]
Filename: "{app}\node\node.exe"; Parameters: """{app}\{#Launcher}"""; WorkingDir: "{app}"; Description: "{cm:LaunchProgram,Wattly}"; Flags: postinstall nowait skipifsilent runminimized

[Code]
function IsUpgrade: Boolean;
begin
  Result := FileExists(ExpandConstant('{app}\node\node.exe')) and FileExists(ExpandConstant('{app}\{#Launcher}'));
end;

{ Chiede al gestionale acceso di chiudersi (finisce le richieste e chiude il database) e aspetta. Vero se è spento. }
function CloseWattly: Boolean;
var
  Code: Integer;
begin
  Result := True;
  if IsUpgrade then
    Result := Exec(ExpandConstant('{app}\node\node.exe'), ExpandConstant('"{app}\{#Launcher}" --chiudi'), '', SW_HIDE, ewWaitUntilTerminated, Code) and (Code = 0);
end;

function PrepareToInstall(var NeedsRestart: Boolean): String;
begin
  Result := '';
  if not CloseWattly then
    Result := CustomMessage('NotClosed');
end;

function InitializeUninstall: Boolean;
begin
  Result := CloseWattly;
  if not Result then
    SuppressibleMsgBox(CustomMessage('NotClosed'), mbError, MB_OK, IDOK);
end;
