[Setup]
AppId=Veil.Desktop
AppName=Veil
AppVersion={#Version}
AppPublisher=Veil contributors
AppPublisherURL=https://github.com/tmkook/veil
DefaultDirName={localappdata}\Programs\Veil
PrivilegesRequired=lowest
ArchitecturesAllowed=x64
ArchitecturesInstallIn64BitMode=x64
DisableProgramGroupPage=yes
DisableWelcomePage=no
LicenseFile={#VeilSource}\LICENSE
OutputBaseFilename=Veil-Setup
Compression=lzma2
SolidCompression=yes
WizardStyle=modern

[Files]
Source: "{#VeilSource}\*"; DestDir: "{app}"; Flags: ignoreversion recursesubdirs createallsubdirs

[Icons]
Name: "{userprograms}\Veil"; Filename: "{app}\Veil.cmd"; WorkingDir: "{app}"; Flags: runminimized

[Run]
Filename: "{app}\Veil.cmd"; WorkingDir: "{app}"; Description: "Launch Veil"; Flags: postinstall nowait skipifsilent runminimized
