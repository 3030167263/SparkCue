param([Parameter(Mandatory=$true)][string]$OutputPath)
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Drawing
$source = [System.Drawing.SystemIcons]::Application.ToBitmap()
$bitmap = New-Object System.Drawing.Bitmap 256,256
$graphics = [System.Drawing.Graphics]::FromImage($bitmap)
$png = New-Object System.IO.MemoryStream
try {
  $graphics.Clear([System.Drawing.Color]::Transparent)
  $graphics.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
  $graphics.DrawImage($source,0,0,256,256)
  $bitmap.Save($png,[System.Drawing.Imaging.ImageFormat]::Png)
  $data = $png.ToArray()
  $stream = [System.IO.File]::Create($OutputPath)
  $writer = New-Object System.IO.BinaryWriter $stream
  try {
    $writer.Write([uint16]0); $writer.Write([uint16]1); $writer.Write([uint16]1)
    $writer.Write([byte]0); $writer.Write([byte]0); $writer.Write([byte]0); $writer.Write([byte]0)
    $writer.Write([uint16]1); $writer.Write([uint16]32); $writer.Write([uint32]$data.Length); $writer.Write([uint32]22)
    $writer.Write($data)
  } finally { $writer.Dispose(); $stream.Dispose() }
} finally { $graphics.Dispose(); $bitmap.Dispose(); $source.Dispose(); $png.Dispose() }
