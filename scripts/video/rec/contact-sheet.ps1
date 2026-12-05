# Build one labelled contact sheet from a folder of screenshots (fast visual QA).
#
#   powershell -NoProfile -ExecutionPolicy Bypass -File scripts\video\rec\contact-sheet.ps1 `
#     -Dir D:\siyige\media\raw\self\modules\shots -Out _contact-sheet.png -Cols 4 -CellW 480 -CellH 270
#
# Implementation notes:
#  * ffmpeg tile filter misbehaved here (only the last two frames landed, rest black), so this
#    draws with System.Drawing instead - also lets us print file names under each cell.
#  * Keep this file ASCII-only: Windows PowerShell 5.1 reads BOM-less .ps1 as ANSI and
#    non-ASCII characters break the parser with UnexpectedToken.
param(
  [Parameter(Mandatory = $true)][string]$Dir,
  [string]$Pattern = '*.png',
  [string]$Out = '_contact-sheet.png',
  [int]$Cols = 4,
  [int]$CellW = 480,
  [int]$CellH = 270
)

Add-Type -AssemblyName System.Drawing

$files = Get-ChildItem -Path $Dir -Filter $Pattern -File | Where-Object { $_.Name -notlike '_*' } | Sort-Object Name
if ($files.Count -eq 0) { throw "no images in $Dir" }

$pad = 14
$capH = 26
$rows = [math]::Ceiling($files.Count / $Cols)
$W = $Cols * ($CellW + $pad) + $pad
$H = $rows * ($CellH + $capH + $pad) + $pad

$bmp = New-Object System.Drawing.Bitmap($W, $H)
$g = [System.Drawing.Graphics]::FromImage($bmp)
$g.Clear([System.Drawing.Color]::FromArgb(10, 11, 13))
$g.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
$g.TextRenderingHint = [System.Drawing.Text.TextRenderingHint]::AntiAlias
$font = New-Object System.Drawing.Font('Consolas', 11)
$brush = New-Object System.Drawing.SolidBrush([System.Drawing.Color]::FromArgb(190, 190, 195))

$i = 0
foreach ($f in $files) {
  $col = $i % $Cols
  $row = [math]::Floor($i / $Cols)
  $x = $pad + $col * ($CellW + $pad)
  $y = $pad + $row * ($CellH + $capH + $pad)

  $img = [System.Drawing.Image]::FromFile($f.FullName)
  $scale = [math]::Min($CellW / $img.Width, $CellH / $img.Height)
  $dw = [int]($img.Width * $scale)
  $dh = [int]($img.Height * $scale)
  $dx = $x + [int](($CellW - $dw) / 2)
  $dy = $y + [int](($CellH - $dh) / 2)
  $g.DrawImage($img, $dx, $dy, $dw, $dh)
  $img.Dispose()

  $label = '{0:d2}  {1}' -f ($i + 1), $f.Name
  $g.DrawString($label, $font, $brush, $x + 2, ($y + $CellH + 5))
  $i++
}

$outPath = if ([System.IO.Path]::IsPathRooted($Out)) { $Out } else { Join-Path $Dir $Out }
$bmp.Save($outPath, [System.Drawing.Imaging.ImageFormat]::Png)
$g.Dispose()
$bmp.Dispose()

"sheet -> $outPath  ($($files.Count) images, $Cols x $rows, ${W}x${H})"
