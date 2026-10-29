#ifndef AppVersion
  #define AppVersion "0.1.0"
#endif
#ifndef PayloadDir
  #error PayloadDir must point to the assembled distribution
#endif
#ifndef ReleaseDir
  #error ReleaseDir must point to the output directory
#endif

[Setup]
AppId={{982E04A2-AF39-4F20-9C07-E6142B21D6EC}
AppName=Story2VideoAgent
AppVersion={#AppVersion}
AppPublisher=Story2VideoAgent contributors
AppPublisherURL=https://github.com/Tyysr62/Story2VideoAgent
DefaultDirName={localappdata}\Programs\Story2VideoAgent
DefaultGroupName=Story2VideoAgent
PrivilegesRequired=lowest
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
MinVersion=10.0
OutputDir={#ReleaseDir}
OutputBaseFilename=Story2VideoAgent-{#AppVersion}-win-x64-Setup
Compression=lzma2/fast
SolidCompression=yes
WizardStyle=modern
UninstallDisplayIcon={app}\Story2VideoAgent.exe
AppMutex=Local\Story2VideoAgent.Desktop
CloseApplications=no
RestartApplications=no
LicenseFile={#PayloadDir}\licenses\Story2VideoAgent-MIT.txt
InfoAfterFile={#PayloadDir}\INSTALL.txt

[Languages]
Name: "chinesesimplified"; MessagesFile: "compiler:Languages\ChineseSimplified.isl"
Name: "english"; MessagesFile: "compiler:Default.isl"

[Tasks]
Name: "desktopicon"; Description: "创建桌面快捷方式"; GroupDescription: "快捷方式："; Flags: unchecked

[Files]
Source: "{#PayloadDir}\*"; DestDir: "{app}"; Flags: ignoreversion recursesubdirs createallsubdirs

[Icons]
Name: "{group}\Story2VideoAgent"; Filename: "{app}\Story2VideoAgent.exe"; WorkingDir: "{app}"
Name: "{group}\打开配置"; Filename: "{app}\Story2VideoAgent.exe"; Parameters: "--configure"; WorkingDir: "{app}"
Name: "{group}\停止服务"; Filename: "{app}\Story2VideoAgent.exe"; Parameters: "--stop"; WorkingDir: "{app}"
Name: "{autodesktop}\Story2VideoAgent"; Filename: "{app}\Story2VideoAgent.exe"; WorkingDir: "{app}"; Tasks: desktopicon

[Run]
Filename: "{app}\Story2VideoAgent.exe"; Description: "打开 Story2VideoAgent / 首次配置"; Flags: nowait postinstall skipifsilent

; User configuration, databases, logs and generated assets are never installed
; below {app} and have no uninstall deletion rule.

[Code]
function BackendIsRunning: Boolean;
var
  ExitCode: Integer;
begin
  Result := False;
  if FileExists(ExpandConstant('{app}\Story2VideoAgent.exe')) then
    if Exec(ExpandConstant('{app}\Story2VideoAgent.exe'), '--status --headless',
      ExpandConstant('{app}'), SW_HIDE, ewWaitUntilTerminated, ExitCode) then
      Result := ExitCode = 0;
end;

function PrepareToInstall(var NeedsRestart: Boolean): String;
begin
  Result := '';
  if BackendIsRunning then
    Result := 'Story2VideoAgent 后台仍在运行，请使用开始菜单的「停止服务」，等待任务完成后再安装。';
end;

function InitializeUninstall: Boolean;
begin
  Result := not BackendIsRunning;
  if not Result then
    MsgBox('Story2VideoAgent 后台仍在运行，请先停止服务并等待任务完成后再卸载。', mbError, MB_OK);
end;
