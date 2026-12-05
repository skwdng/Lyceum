# 修复显示器分辨率：把被虚拟显示器改歪的分辨率拉回物理屏原生值
# 用途：GameViewer / ToDesk 等虚拟显示驱动会把桌面改成非物理原生分辨率（例如 2832x1316），
#       导致画面被缩放、文字发虚、比例不对。本脚本改回物理屏的原生模式。
#
# 用法：
#   powershell -ExecutionPolicy Bypass -File fix-display.ps1
#   powershell -ExecutionPolicy Bypass -File fix-display.ps1 -Width 2560 -Height 1440 -Hz 144
#   powershell -ExecutionPolicy Bypass -File fix-display.ps1 -WhatIf     # 只看不改

param(
    [int]$Width  = 2560,
    [int]$Height = 1440,
    [int]$Hz     = 144,
    [switch]$WhatIf
)

$code = @'
using System;
using System.Runtime.InteropServices;
public static class DispTool {
  [StructLayout(LayoutKind.Sequential, CharSet=CharSet.Ansi)]
  public struct DEVMODE {
    [MarshalAs(UnmanagedType.ByValTStr, SizeConst=32)] public string dmDeviceName;
    public ushort dmSpecVersion, dmDriverVersion, dmSize, dmDriverExtra;
    public uint dmFields;
    public int dmPositionX, dmPositionY;
    public uint dmDisplayOrientation, dmDisplayFixedOutput;
    public short dmColor, dmDuplex, dmYResolution, dmTTOption, dmCollate;
    [MarshalAs(UnmanagedType.ByValTStr, SizeConst=32)] public string dmFormName;
    public ushort dmLogPixels;
    public uint dmBitsPerPel, dmPelsWidth, dmPelsHeight, dmDisplayFlags, dmDisplayFrequency;
    public uint dmICMMethod, dmICMIntent, dmMediaType, dmDitherType, dmReserved1, dmReserved2, dmPanningWidth, dmPanningHeight;
  }
  [StructLayout(LayoutKind.Sequential, CharSet=CharSet.Ansi)]
  public struct DISPLAY_DEVICE {
    public int cb;
    [MarshalAs(UnmanagedType.ByValTStr, SizeConst=32)] public string DeviceName;
    [MarshalAs(UnmanagedType.ByValTStr, SizeConst=128)] public string DeviceString;
    public int StateFlags;
    [MarshalAs(UnmanagedType.ByValTStr, SizeConst=128)] public string DeviceID;
    [MarshalAs(UnmanagedType.ByValTStr, SizeConst=128)] public string DeviceKey;
  }
  [DllImport("user32.dll", CharSet=CharSet.Ansi, SetLastError=true)]
  public static extern bool EnumDisplaySettingsA(string dev, int mode, ref DEVMODE dm);
  [DllImport("user32.dll", CharSet=CharSet.Ansi, SetLastError=true)]
  public static extern int ChangeDisplaySettingsExA(string dev, ref DEVMODE dm, IntPtr hwnd, uint flags, IntPtr param);
  [DllImport("user32.dll", CharSet=CharSet.Ansi, SetLastError=true)]
  public static extern bool EnumDisplayDevicesA(string dev, uint num, ref DISPLAY_DEVICE dd, uint flags);

  const uint DM_PELSWIDTH=0x80000, DM_PELSHEIGHT=0x100000, DM_DISPLAYFREQUENCY=0x400000, DM_BITSPERPEL=0x40000;

  public static string PrimaryDevice() {
    for (uint i=0;;i++) {
      DISPLAY_DEVICE dd = new DISPLAY_DEVICE();
      dd.cb = Marshal.SizeOf(typeof(DISPLAY_DEVICE));
      if (!EnumDisplayDevicesA(null, i, ref dd, 0)) break;
      // 0x08000005 = ACTIVE | PRIMARY | ATTACHED_TO_DESKTOP
      if ((dd.StateFlags & 0x4) != 0) return dd.DeviceName + "|" + dd.DeviceString;
      if (i > 30) break;
    }
    return null;
  }
  public static string Current(string dev) {
    DEVMODE dm = new DEVMODE();
    dm.dmSize = (ushort)Marshal.SizeOf(typeof(DEVMODE));
    if (!EnumDisplaySettingsA(dev, -1, ref dm)) return "FAIL";
    return dm.dmPelsWidth + "x" + dm.dmPelsHeight + "@" + dm.dmDisplayFrequency;
  }
  public static string Apply(string dev, int w, int h, int hz, bool testOnly) {
    DEVMODE pick = new DEVMODE(); bool found = false; bool exact = false;
    for (int i=0;;i++) {
      DEVMODE m = new DEVMODE();
      m.dmSize = (ushort)Marshal.SizeOf(typeof(DEVMODE));
      if (!EnumDisplaySettingsA(dev, i, ref m)) break;
      if (m.dmPelsWidth==w && m.dmPelsHeight==h) {
        if (!found) { pick = m; found = true; }
        if (m.dmDisplayFrequency==hz) { pick = m; exact = true; break; }
      }
      if (i > 3000) break;
    }
    if (!found) return "FAIL: 该设备不支持 " + w + "x" + h;
    pick.dmFields = DM_PELSWIDTH | DM_PELSHEIGHT | DM_DISPLAYFREQUENCY | DM_BITSPERPEL;
    uint flags = testOnly ? 2u : 1u;   // 2=CDS_TEST 只检测, 1=CDS_UPDATEREGISTRY 应用并写入注册表
    int rc = ChangeDisplaySettingsExA(dev, ref pick, IntPtr.Zero, flags, IntPtr.Zero);
    return "rc=" + rc + " 目标=" + pick.dmPelsWidth + "x" + pick.dmPelsHeight + "@" + pick.dmDisplayFrequency + (exact ? " (精确匹配刷新率)" : " (刷新率回退到最接近值)");
  }
}
'@

Add-Type -TypeDefinition $code -ErrorAction Stop

$info = [DispTool]::PrimaryDevice()
if (-not $info) { Write-Error "找不到主显示设备"; exit 1 }
$dev, $adapter = $info -split '\|'

Write-Host "主显示适配器 : $adapter" -ForegroundColor Cyan
Write-Host "设备名       : $dev" -ForegroundColor Cyan
Write-Host "当前模式     : $([DispTool]::Current($dev))" -ForegroundColor Yellow
Write-Host "目标模式     : ${Width}x${Height}@${Hz}" -ForegroundColor Green
Write-Host ""

if ($adapter -match 'Virtual') {
    Write-Host "[注意] 主显示器是虚拟显示适配器（$adapter）。" -ForegroundColor DarkYellow
    Write-Host "       这通常是 GameViewer / ToDesk / 向日葵等串流软件创建的。" -ForegroundColor DarkYellow
    Write-Host "       本脚本只改分辨率，不改显示器拓扑（不会断开远程连接）。" -ForegroundColor DarkYellow
    Write-Host ""
}

if ($WhatIf) {
    Write-Host "只检测不修改：" -ForegroundColor Cyan
    Write-Host ([DispTool]::Apply($dev, $Width, $Height, $Hz, $true))
    exit 0
}

$r = [DispTool]::Apply($dev, $Width, $Height, $Hz, $false)
Write-Host "执行结果     : $r"

Start-Sleep -Milliseconds 1200
$after = [DispTool]::Current($dev)
Write-Host "切换后模式   : $after" -ForegroundColor Yellow

if ($after -eq "${Width}x${Height}@${Hz}") {
    Write-Host "OK  分辨率已回到物理屏原生值，画面 1:1 映射，不再缩放。" -ForegroundColor Green
} else {
    Write-Host "警告  模式未保持（被驱动程序立即覆盖）。" -ForegroundColor Red
    Write-Host "      解决办法：在 GameViewer / ToDesk 的设置里把串流分辨率改成 ${Width}x${Height}，" -ForegroundColor Red
    Write-Host "      或退出该串流软件后重跑本脚本。" -ForegroundColor Red
}
