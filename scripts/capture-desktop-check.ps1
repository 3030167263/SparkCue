param([Parameter(Mandatory=$true)][string]$WindowHandle, [Parameter(Mandatory=$true)][string]$OutputPath)
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Drawing
Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
public static class CaptureCheckNative {
  [StructLayout(LayoutKind.Sequential)] public struct RECT { public int Left, Top, Right, Bottom; }
  [DllImport("user32.dll", SetLastError=true)] public static extern bool GetWindowRect(IntPtr window, out RECT rect);
  [DllImport("user32.dll", SetLastError=true)] public static extern bool GetWindowDisplayAffinity(IntPtr window, out uint affinity);
  [DllImport("user32.dll")] public static extern bool SetProcessDPIAware();
  [DllImport("user32.dll")] public static extern IntPtr GetDC(IntPtr window);
  [DllImport("user32.dll")] public static extern int ReleaseDC(IntPtr window, IntPtr dc);
  [DllImport("gdi32.dll", SetLastError=true)] public static extern bool BitBlt(IntPtr target,int x,int y,int width,int height,IntPtr source,int sx,int sy,uint operation);
}
'@
[void][CaptureCheckNative]::SetProcessDPIAware()
$taskHandle = [IntPtr]::new([Convert]::ToInt64($WindowHandle.Replace('0x',''),16))
$taskRect = [CaptureCheckNative+RECT]::new()
if (-not [CaptureCheckNative]::GetWindowRect($taskHandle,[ref]$taskRect)) { throw 'Cannot query the actual physical window rectangle' }
[uint32]$taskAffinity=0
$taskQuery=[CaptureCheckNative]::GetWindowDisplayAffinity($taskHandle,[ref]$taskAffinity)
$taskQueryError=if ($taskQuery) { 0 } else { [Runtime.InteropServices.Marshal]::GetLastWin32Error() }
# Capture an interior 100x100 screen region, not webContents/PrintWindow.
$taskX=[int](($taskRect.Left+$taskRect.Right)/2)-50
$taskY=[int](($taskRect.Top+$taskRect.Bottom)/2)-50
$taskBitmap=[Drawing.Bitmap]::new(100,100)
$taskGraphics=[Drawing.Graphics]::FromImage($taskBitmap)
$taskSource=[CaptureCheckNative]::GetDC([IntPtr]::Zero)
$taskTarget=$taskGraphics.GetHdc()
try {
  if (-not [CaptureCheckNative]::BitBlt($taskTarget,0,0,100,100,$taskSource,$taskX,$taskY,0x40CC0020)) {
    throw ('Desktop BitBlt failed: '+[Runtime.InteropServices.Marshal]::GetLastWin32Error())
  }
} finally { $taskGraphics.ReleaseHdc($taskTarget); [void][CaptureCheckNative]::ReleaseDC([IntPtr]::Zero,$taskSource) }
try {
  $taskMarkerPixels=0
  for ($taskRow=0; $taskRow -lt 100; $taskRow++) { for ($taskCol=0; $taskCol -lt 100; $taskCol++) {
    $taskPixel=$taskBitmap.GetPixel($taskCol,$taskRow)
    if ($taskPixel.R -gt 245 -and $taskPixel.G -lt 10 -and $taskPixel.B -gt 177 -and $taskPixel.B -lt 197) { $taskMarkerPixels++ }
  } }
  $taskBitmap.Save($OutputPath,[Drawing.Imaging.ImageFormat]::Png)
  [pscustomobject]@{querySucceeded=$taskQuery;queryError=$taskQueryError;affinity=$taskAffinity;markerPixels=$taskMarkerPixels;x=$taskX;y=$taskY;captureMethod='external desktop GetDC + BitBlt SRCCOPY|CAPTUREBLT'} | ConvertTo-Json -Compress
} finally { $taskGraphics.Dispose(); $taskBitmap.Dispose() }
