Add-Type -AssemblyName System.Drawing

$size = 256
$bmp = New-Object System.Drawing.Bitmap($size, $size)
$g = [System.Drawing.Graphics]::FromImage($bmp)
$g.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::AntiAlias
$g.Clear([System.Drawing.Color]::Transparent)

$rect = New-Object System.Drawing.RectangleF(8, 8, 240, 240)
$path = New-Object System.Drawing.Drawing2D.GraphicsPath
$r = 54
$d = $r * 2
$path.AddArc($rect.X, $rect.Y, $d, $d, 180, 90)
$path.AddArc($rect.Right - $d, $rect.Y, $d, $d, 270, 90)
$path.AddArc($rect.Right - $d, $rect.Bottom - $d, $d, $d, 0, 90)
$path.AddArc($rect.X, $rect.Bottom - $d, $d, $d, 90, 90)
$path.CloseFigure()

$bg = New-Object System.Drawing.Drawing2D.LinearGradientBrush($rect, [System.Drawing.Color]::FromArgb(255, 48, 42, 34), [System.Drawing.Color]::FromArgb(255, 26, 23, 19), 135)
$g.FillPath($bg, $path)
$border = New-Object System.Drawing.Pen([System.Drawing.Color]::FromArgb(34, 255, 244, 226), 1.4)
$g.DrawPath($border, $path)

$cream = New-Object System.Drawing.SolidBrush([System.Drawing.Color]::FromArgb(255, 248, 242, 230))
$left = [System.Drawing.Point[]]@(
  (New-Object System.Drawing.Point(56, 96)),
  (New-Object System.Drawing.Point(124, 87)),
  (New-Object System.Drawing.Point(124, 185)),
  (New-Object System.Drawing.Point(56, 196))
)
$right = [System.Drawing.Point[]]@(
  (New-Object System.Drawing.Point(132, 87)),
  (New-Object System.Drawing.Point(200, 96)),
  (New-Object System.Drawing.Point(200, 196)),
  (New-Object System.Drawing.Point(132, 185))
)
$g.FillPolygon($cream, $left)
$g.FillPolygon($cream, $right)

$dot = New-Object System.Drawing.SolidBrush([System.Drawing.Color]::FromArgb(255, 178, 68, 48))
$g.FillEllipse($dot, 188, 188, 15, 15)

$outDir = Join-Path $PSScriptRoot "..\build"
New-Item -ItemType Directory -Force -Path $outDir | Out-Null
$outPng = Join-Path $outDir "icon.png"
$bmp.Save($outPng, [System.Drawing.Imaging.ImageFormat]::Png)

foreach ($iconSize in @(16, 32, 48, 64, 128, 256)) {
  $scaled = New-Object System.Drawing.Bitmap($iconSize, $iconSize)
  $sg = [System.Drawing.Graphics]::FromImage($scaled)
  $sg.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
  $sg.PixelOffsetMode = [System.Drawing.Drawing2D.PixelOffsetMode]::HighQuality
  $sg.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::AntiAlias
  $sg.DrawImage($bmp, 0, 0, $iconSize, $iconSize)
  $scaled.Save((Join-Path $outDir "icon-$iconSize.png"), [System.Drawing.Imaging.ImageFormat]::Png)
  $sg.Dispose()
  $scaled.Dispose()
}

$g.Dispose()
$bmp.Dispose()
Write-Output "Icons created: $outPng"

