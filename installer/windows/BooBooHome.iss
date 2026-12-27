; BooBooHome for Windows: the server, its Windows service, and the icon by the clock.
; Built by installer/windows/build.ps1 on GitHub's Windows machines.
#ifndef AppVersion
  #define AppVersion "0.0.0"
#endif

[Setup]
AppId={{5E0B7C52-3D5B-4F0E-9B8A-7C3B1E6F4A21}
AppName=BooBooHome
AppVersion={#AppVersion}
AppVerName=BooBooHome {#AppVersion}
AppPublisher=BooBooHome
DefaultDirName={autopf}\BooBooHome
DisableDirPage=yes
DefaultGroupName=BooBooHome
DisableProgramGroupPage=yes
PrivilegesRequired=admin
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
MinVersion=10.0
OutputDir={#OutputDir}
OutputBaseFilename=BooBooHomeSetup-{#AppVersion}
SetupIconFile={#SourceDir}\tray\booboohome.ico
Compression=lzma2/max
SolidCompression=yes
WizardStyle=modern
CloseApplications=no
SetupMutex=BooBooHomeSetupMutex,Global\BooBooHomeSetupMutex
UninstallDisplayName=BooBooHome
UninstallDisplayIcon={app}\tray\BooBooHomeTray.exe

[InstallDelete]
Type: filesandordirs; Name: "{app}\app"

[Files]
Source: "{#SourceDir}\*"; DestDir: "{app}"; Flags: recursesubdirs createallsubdirs ignoreversion

[Icons]
Name: "{group}\BooBooHome"; Filename: "{app}\tray\BooBooHomeTray.exe"; Comment: "The server window, and the icon by the clock"
Name: "{group}\Set up BooBooHome"; Filename: "{app}\tray\BooBooHomeTray.exe"; Parameters: "--setup"; Comment: "Make the first login"
Name: "{group}\Turn on phone access"; Filename: "{app}\tray\BooBooHomeTray.exe"; Parameters: "--phones"; Comment: "Use BooBooHome from your phones, through Tailscale"
Name: "{group}\Locked out of BooBooHome"; Filename: "{app}\tray\BooBooHomeTray.exe"; Parameters: "--unlock"; Comment: "Pick a new password at the server"

[Registry]
Root: HKLM; Subkey: "Software\Microsoft\Windows\CurrentVersion\Run"; ValueType: string; ValueName: "BooBooHome"; ValueData: """{app}\tray\BooBooHomeTray.exe"" --start"; Flags: uninsdeletevalue

[Run]
Filename: "{app}\tray\BooBooHomeTray.exe"; Parameters: "--start"; Flags: nowait runasoriginaluser skipifsilent; Check: Worked
Filename: "{code:OpenUrl}"; Description: "{code:OpenLabel}"; Flags: postinstall shellexec nowait skipifsilent runasoriginaluser; Check: Worked

[UninstallRun]
Filename: "{sys}\taskkill.exe"; Parameters: "/IM BooBooHomeTray.exe /F"; Flags: runhidden waituntilterminated; RunOnceId: "StopTray"
Filename: "{sys}\WindowsPowerShell\v1.0\powershell.exe"; Parameters: "-NoProfile -ExecutionPolicy Bypass -File ""{app}\scripts\remove.ps1"""; Flags: runhidden waituntilterminated; RunOnceId: "RemoveService"

[Code]
var
  Ok: Boolean;
  First: Boolean;
  Url: String;
  Why: String;

function Worked(): Boolean;
begin
  Result := Ok;
end;

function OpenUrl(Param: String): String;
begin
  Result := Url;
end;

function OpenLabel(Param: String): String;
begin
  if First then
    Result := 'Make your login now'
  else
    Result := 'Open BooBooHome now';
end;

{ Stops the old version before its files are replaced. }
function PrepareToInstall(var NeedsRestart: Boolean): String;
var
  Code: Integer;
begin
  Result := '';
  Exec(ExpandConstant('{sys}\taskkill.exe'), '/IM BooBooHomeTray.exe /F', '', SW_HIDE, ewWaitUntilTerminated, Code);
  Exec(ExpandConstant('{sys}\WindowsPowerShell\v1.0\powershell.exe'),
    '-NoProfile -Command "$s = Get-Service BooBooHome -ErrorAction SilentlyContinue; if ($s) { try { Stop-Service BooBooHome -Force -ErrorAction Stop; $s.WaitForStatus(''Stopped'', ''00:00:40'') } catch { exit 1 } }; exit 0"',
    '', SW_HIDE, ewWaitUntilTerminated, Code);
  if Code <> 0 then
    Result := 'BooBooHome couldn''t be stopped for the update, so nothing was changed. Restart the computer, then run this again.';
end;

procedure CurStepChanged(CurStep: TSetupStep);
var
  Code: Integer;
  ResultFile: String;
  Lines: TArrayOfString;
begin
  if CurStep <> ssPostInstall then
    exit;
  WizardForm.StatusLabel.Caption := 'Starting BooBooHome...';
  ResultFile := ExpandConstant('{tmp}\result.txt');
  Exec(ExpandConstant('{sys}\WindowsPowerShell\v1.0\powershell.exe'), '-NoProfile -ExecutionPolicy Bypass -File "' + ExpandConstant('{app}\scripts\configure.ps1') +
    '" -InstallDir "' + ExpandConstant('{app}') + '" -ResultFile "' + ResultFile + '"', '', SW_HIDE, ewWaitUntilTerminated, Code);
  Why := 'The set-up script didn''t finish.';
  if LoadStringsFromFile(ResultFile, Lines) and (GetArrayLength(Lines) >= 2) then
  begin
    Ok := (Code = 0) and (Lines[0] <> 'failed');
    First := Lines[0] = 'first';
    if Ok then Url := Lines[1] else Why := Lines[1];
  end;
  if not Ok then
    SuppressibleMsgBox('BooBooHome was copied to this computer, but it isn''t running yet.' + #13#10#13#10 + Why + #13#10#13#10 +
      'The details are in ' + ExpandConstant('{commonappdata}\BooBooHome\setup-logs\setup.log') + '.', mbError, MB_OK, IDOK);
end;

function GetCustomSetupExitCode(): Integer;
begin
  if Ok then Result := 0 else Result := 20;
end;

procedure CurPageChanged(CurPageID: Integer);
begin
  if CurPageID <> wpFinished then
    exit;
  if not Ok then
    WizardForm.FinishedLabel.Caption := 'BooBooHome isn''t running yet. ' + Why
  else if First then
    WizardForm.FinishedLabel.Caption := 'BooBooHome is running, and starts by itself whenever this computer does.' + #13#10#13#10 + 'Next, make your login. Have your phone''s authenticator app ready.'
  else
    WizardForm.FinishedLabel.Caption := 'BooBooHome has been updated and is running. Everything you had is still there.';
end;

procedure CurUninstallStepChanged(CurUninstallStep: TUninstallStep);
begin
  if CurUninstallStep = usPostUninstall then
    SuppressibleMsgBox('BooBooHome has been removed. Your calendar, photos and logins were kept in ' + ExpandConstant('{commonappdata}\BooBooHome') +
      ', so installing it again picks up where you left off. Delete that folder only if you no longer want them.', mbInformation, MB_OK, IDOK);
end;
