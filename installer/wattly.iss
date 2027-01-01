; Installatore di Wattly per Windows (Inno Setup 7.1). Lo compilano il workflow .github/workflows/release.yml e installer/setup_locale.mjs:
;   iscc /DAppVersion=1.1.0 installer\wattly.iss      (prima: node installer/prepara_pacchetto.mjs)
; Il programma va in %LOCALAPPDATA%\Programs\Wattly, senza diritti di amministratore.
; I collegamenti aprono electron\Wattly.exe, la finestra. node\node.exe esegue il server e, con avvia_installato.mjs --chiudi, chiude Wattly.
; I dati stanno in %LOCALAPPDATA%\Wattly e l'installatore non li tocca mai, nemmeno alla disinstallazione. Fa eccezione la cartella finestra,
; che non contiene dati: posizione della finestra, accesso e memoria delle pagine. Si toglie solo disinstallando.
; Sopra una versione fino alla 1.4.0 (finestra nera e browser) si installa allo stesso modo: stessi collegamenti, che ora aprono Wattly.exe.

#ifndef AppVersion
  #error Indicare la versione con /DAppVersion=x.y.z
#endif
; Il numero di build lo passa solo setup_locale.mjs: il rilascio pubblicato resta senza, coi suoi nomi
#ifdef AppBuild
  #define BuildName "-build." + AppBuild
  #define BuildTitle " (build " + AppBuild + ")"
#else
  #define BuildName ""
  #define BuildTitle ""
#endif
#define Launcher "scripts\windows\avvia_installato.mjs"
#define Exe "electron\Wattly.exe"
; Lo stesso di desktop/main.mjs: la barra delle applicazioni unisce così la finestra e il collegamento
#define WindowId "DannyPerondi.Wattly"

[Setup]
AppId={{E47C1A52-6D0B-4C39-9E0F-5B7C3F2D8A61}
AppName=Wattly
AppVersion={#AppVersion}
AppVerName=Wattly {#AppVersion}{#BuildTitle}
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
OutputBaseFilename=Wattly-{#AppVersion}{#BuildName}-Setup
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
Type: filesandordirs; Name: "{app}\electron"; Check: IsUpgrade
Type: filesandordirs; Name: "{app}\desktop"; Check: IsUpgrade
Type: files; Name: "{userstartup}\Wattly.lnk"; Tasks: not autostart
Type: files; Name: "{userdesktop}\Wattly.lnk"; Tasks: not desktopicon

[Files]
Source: "out\app\*"; DestDir: "{app}"; Flags: ignoreversion recursesubdirs createallsubdirs

[Icons]
Name: "{group}\Wattly"; Filename: "{app}\{#Exe}"; WorkingDir: "{app}"; IconFilename: "{app}\wattly.ico"; AppUserModelID: "{#WindowId}"
Name: "{group}\{cm:CloseIcon}"; Filename: "{app}\node\node.exe"; Parameters: """{app}\{#Launcher}"" --chiudi"; WorkingDir: "{app}"; IconFilename: "{app}\wattly.ico"; Flags: runminimized
Name: "{group}\{cm:DataIcon}"; Filename: "{localappdata}\Wattly"
Name: "{userdesktop}\Wattly"; Filename: "{app}\{#Exe}"; WorkingDir: "{app}"; IconFilename: "{app}\wattly.ico"; AppUserModelID: "{#WindowId}"; Tasks: desktopicon
Name: "{userstartup}\Wattly"; Filename: "{app}\{#Exe}"; Parameters: "--solo-icona"; WorkingDir: "{app}"; IconFilename: "{app}\wattly.ico"; AppUserModelID: "{#WindowId}"; Tasks: autostart

[Run]
Filename: "{app}\{#Exe}"; WorkingDir: "{app}"; Description: "{cm:LaunchProgram,Wattly}"; Flags: postinstall nowait skipifsilent

[UninstallDelete]
; Solo i file della finestra, dopo che Wattly si è chiuso (InitializeUninstall): i dati, accanto, restano
Type: filesandordirs; Name: "{localappdata}\Wattly\finestra"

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
