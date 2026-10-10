param([Parameter(Mandatory=$true)][uint32]$TargetProcessId,
  [Parameter(Mandatory=$true)][string]$ExpectedTitle)
$ErrorActionPreference = 'Stop'
Add-Type -TypeDefinition @'
using System; using System.Text; using System.Runtime.InteropServices;
public static class SparkCueDialogCheck {
  public delegate bool Callback(IntPtr window, IntPtr parameter);
  [DllImport("user32.dll")] static extern bool EnumWindows(Callback callback, IntPtr parameter);
  [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr window, out uint pid);
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] static extern int GetWindowText(IntPtr window, StringBuilder text, int count);
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] static extern int GetClassName(IntPtr window, StringBuilder text, int count);
  [DllImport("user32.dll", SetLastError=true)] public static extern bool GetWindowDisplayAffinity(IntPtr window, out uint affinity);
  [DllImport("user32.dll", SetLastError=true)] static extern bool PostMessage(IntPtr window, uint message, IntPtr wparam, IntPtr lparam);
  public static IntPtr Find(uint target, string expected) {
    IntPtr result=IntPtr.Zero;
    EnumWindows((window, parameter) => { uint owner; GetWindowThreadProcessId(window, out owner);
      if(owner==target) { var title=new StringBuilder(300); var cls=new StringBuilder(100);
        GetWindowText(window,title,300); GetClassName(window,cls,100);
        if(title.ToString()==expected && cls.ToString()=="#32770") result=window; }
      return true; },IntPtr.Zero); return result;
  }
  public static bool Cancel(IntPtr window,uint target,string expected) {
    // Revalidate immediately before closing; never touch a foreign/test-unrelated HWND.
    return Find(target,expected)==window && PostMessage(window,0x10,IntPtr.Zero,IntPtr.Zero);
  }
}
'@
$taskDeadline=(Get-Date).AddSeconds(15)
$taskWindow=[IntPtr]::Zero
do {
  $taskWindow=[SparkCueDialogCheck]::Find($TargetProcessId,$ExpectedTitle)
  if($taskWindow -ne [IntPtr]::Zero) { break }
  Start-Sleep -Milliseconds 100
} while ((Get-Date) -lt $taskDeadline)
if($taskWindow -eq [IntPtr]::Zero) { throw 'The owned test dialog did not appear' }
try {
  # Allow the guarded native-window poll to observe the newly-created dialog.
  Start-Sleep -Milliseconds 700
  [uint32]$taskAffinity=0
  $taskSucceeded=[SparkCueDialogCheck]::GetWindowDisplayAffinity($taskWindow,[ref]$taskAffinity)
  $taskError=if($taskSucceeded) {0} else {[Runtime.InteropServices.Marshal]::GetLastWin32Error()}
  [pscustomobject]@{handle=('0x'+$taskWindow.ToInt64().ToString('x'));owner=$TargetProcessId;
    title=$ExpectedTitle;querySucceeded=$taskSucceeded;queryError=$taskError;affinity=$taskAffinity} | ConvertTo-Json -Compress
} finally {
  if(-not [SparkCueDialogCheck]::Cancel($taskWindow,$TargetProcessId,$ExpectedTitle)) {throw 'Unable to cancel the owned test dialog'}
}
