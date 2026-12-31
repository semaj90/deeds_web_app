# PureMetal tech demo: comic ink
#
# build.ps1 - builds the demo's cartridge, ComicInk.z64
#
#   .\build.ps1 [-Out <folder>] [-Forge <PureMetalForge.exe>] [-FontTool <pmfont.py>]
#
#   -Out       where the cartridge and everything made on the way goes; without it this folder
#   -Forge     PureMetalForge.exe; without it the one on the PATH
#   -FontTool  the tool that makes the two fonts; without it tools\pmfont.py beside the compiler
# 1. the town and its inks (ci_assets.py: Python with numpy and Pillow)   2. the two fonts (tools/pmfont.py beside the compiler)
# 3. the check: every text against its box, meshes and palettes against their room   4. the program, and where its variables end
param([string]$Out = $PSScriptRoot, [string]$Forge = "", [string]$FontTool = "")
$ErrorActionPreference = "Stop"
if ($Forge -eq "") {
  if (Get-Command PureMetalForge.exe -ErrorAction SilentlyContinue) { $Forge = (Get-Command PureMetalForge.exe).Source }
  else { throw "PureMetalForge.exe was not found: put it on the PATH or pass -Forge <path>" }
}
$Forge = (Resolve-Path $Forge).Path
if ($FontTool -eq "") { $FontTool = Join-Path (Split-Path $Forge) "tools\pmfont.py" }
$tool = (Resolve-Path $FontTool).Path
New-Item -ItemType Directory -Force $Out | Out-Null
$Out = (Resolve-Path $Out).Path
Set-Location $PSScriptRoot
& python -I ci_assets.py $Out
if ($LASTEXITCODE -ne 0) { throw "the town was not made" }
& python -I $tool (Join-Path $PSScriptRoot "Lato-Regular.ttf") (Join-Path $Out "ci_small.pmft") --size 11 --range 0x20-0x7E --style 0=1A1424FF --style 1=C4281EFF | Out-Null
if ($LASTEXITCODE -ne 0) { throw "the font did not build" }
& python -I $tool (Join-Path $PSScriptRoot "Lato-Regular.ttf") (Join-Path $Out "ci_title.pmft") --size 14 --range 0x20-0x7E --style 0=1A1424FF | Out-Null
if ($LASTEXITCODE -ne 0) { throw "the title's font did not build" }
& python -I ci_assets.py --check $Out $tool
if ($LASTEXITCODE -ne 0) { throw "something the program shows or loads does not fit: the lines above say what" }
# (the compiler is a windowed program: PowerShell waits for it and sees its exit code only when it is started this way.
#  It looks for the cartridge's files beside the program first, then beside the output: they are there)
$bin = Join-Path $Out "ComicInk.bin"
Remove-Item (Join-Path $Out "ComicInk.z64") -ErrorAction SilentlyContinue
$fp = Start-Process -FilePath $Forge -ArgumentList '--compile','comic_ink.n64','-o',"`"$bin`"" -NoNewWindow -Wait -PassThru
if ($fp.ExitCode -ne 0) { throw "the demo did not compile" }
# the program and its variables end where the compiler says; the meshes begin at #MESHES
$end = [Convert]::ToInt64((Select-String -Path "$bin.sym" -Pattern "^([0-9A-Fa-f]{8}) __bss_end__").Matches[0].Groups[1].Value, 16)
$meshes = [Convert]::ToInt64((Select-String -Path "comic_ink.n64" -Pattern '^#MESHES = \$([0-9A-Fa-f]{8})').Matches[0].Groups[1].Value, 16)
if ($end -gt $meshes) { Remove-Item (Join-Path $Out "ComicInk.z64"); throw ("the program's variables end at {0:X}, past the meshes at {1:X}" -f $end, $meshes) }
"the program ends at {0:X}, the meshes begin at {1:X}" -f $end, $meshes
"built " + (Join-Path $Out "ComicInk.z64")
