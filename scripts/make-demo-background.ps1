Add-Type -AssemblyName System.Drawing

$width = 1600
$height = 1000
$bmp = New-Object System.Drawing.Bitmap($width, $height)
$g = [System.Drawing.Graphics]::FromImage($bmp)
$g.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::AntiAlias
$g.Clear([System.Drawing.Color]::FromArgb(255, 244, 238, 227))

$rect = New-Object System.Drawing.Rectangle(0, 0, $width, $height)
$bg = New-Object System.Drawing.Drawing2D.LinearGradientBrush($rect, [System.Drawing.Color]::FromArgb(255, 249, 244, 235), [System.Drawing.Color]::FromArgb(255, 230, 219, 203), 135)
$g.FillRectangle($bg, $rect)

$blobs = @(
  @(80, 90, 760, 540, 18, 126, 108, 84),
  @(980, -120, 820, 660, 14, 255, 255, 255),
  @(1030, 520, 700, 560, 12, 146, 124, 96),
  @(-160, 620, 640, 520, 10, 255, 255, 255)
)
foreach ($blob in $blobs) {
  $brush = New-Object System.Drawing.SolidBrush([System.Drawing.Color]::FromArgb($blob[4], $blob[5], $blob[6], $blob[7]))
  $g.FillEllipse($brush, $blob[0], $blob[1], $blob[2], $blob[3])
  $brush.Dispose()
}

$linePen = New-Object System.Drawing.Pen([System.Drawing.Color]::FromArgb(26, 112, 96, 74), 1.5)
$paths = @(
  @(120, 760, 430, 610, 820, 720, 1160, 480),
  @(260, 250, 520, 150, 760, 230, 1040, 140),
  @(900, 850, 1060, 700, 1300, 760, 1510, 640)
)
foreach ($p in $paths) {
  $curve = New-Object System.Drawing.Drawing2D.GraphicsPath
  $curve.AddBezier($p[0], $p[1], $p[2], $p[3], $p[4], $p[5], $p[6], $p[7])
  $g.DrawPath($linePen, $curve)
  $curve.Dispose()
}

$outDir = Join-Path $PSScriptRoot "..\screenshots"
New-Item -ItemType Directory -Force -Path $outDir | Out-Null
$outFile = Join-Path $outDir "demo-background.png"
$bmp.Save($outFile, [System.Drawing.Imaging.ImageFormat]::Png)

$linePen.Dispose()
$bg.Dispose()
$g.Dispose()
$bmp.Dispose()
Write-Output "Demo background created: $outFile"
