<#
  思弈阁 Lyceum — 15 秒样片：字卡 / 字幕条 / 高亮图层 / 封面 生成
  2026-12-05
  用 System.Drawing 把中文全部栅格化成 PNG，ffmpeg 只做合成与运镜，避免 drawtext 中文字体问题。
  输出：media/out/teaser/cards/*.png
#>
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Drawing

$Root    = 'D:\siyige'
$CardDir = Join-Path $Root 'media\out\teaser\cards'
$BuildDir = Join-Path $Root 'media\out\teaser\build'
New-Item -ItemType Directory -Force -Path $CardDir, $BuildDir | Out-Null

# ---------- 设计 token ----------
$BG0    = [System.Drawing.Color]::FromArgb(255, 10, 11, 13)   # 近黑
$BG1    = [System.Drawing.Color]::FromArgb(255, 21, 24, 29)   # 抬亮
$TEXT   = [System.Drawing.Color]::FromArgb(255, 243, 244, 246)
$DIM    = [System.Drawing.Color]::FromArgb(255, 154, 162, 171)
$ACCENT = [System.Drawing.Color]::FromArgb(255, 233, 185, 73)  # 琥珀，呼应「结束发言 / 抓对 +3」
$BAND   = [System.Drawing.Color]::FromArgb(255, 8, 9, 11)

$W = 1920; $H = 1080
$SHOT_H = 984           # 截图片区域高度，下方 96px 留给字幕带
$BAND_H = $H - $SHOT_H  # 96

$TYPO = [System.Drawing.StringFormat]::GenericTypographic
$CENTER = New-Object System.Drawing.StringFormat
$CENTER.Alignment     = [System.Drawing.StringAlignment]::Center
$CENTER.LineAlignment = [System.Drawing.StringAlignment]::Center
$CENTER.FormatFlags   = [System.Drawing.StringFormatFlags]::MeasureTrailingSpaces

function New-Canvas([int]$w, [int]$h, [bool]$opaque) {
    $pf = if ($opaque) { [System.Drawing.Imaging.PixelFormat]::Format32bppArgb } else { [System.Drawing.Imaging.PixelFormat]::Format32bppArgb }
    $bmp = New-Object System.Drawing.Bitmap($w, $h, $pf)
    $g = [System.Drawing.Graphics]::FromImage($bmp)
    $g.SmoothingMode        = [System.Drawing.Drawing2D.SmoothingMode]::AntiAlias
    $g.InterpolationMode    = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
    $g.PixelOffsetMode      = [System.Drawing.Drawing2D.PixelOffsetMode]::HighQuality
    $g.TextRenderingHint    = [System.Drawing.Text.TextRenderingHint]::AntiAlias
    $g.CompositingQuality   = [System.Drawing.Drawing2D.CompositingQuality]::HighQuality
    if ($opaque) { $g.Clear($BG0) } else { $g.Clear([System.Drawing.Color]::FromArgb(0, 0, 0, 0)) }
    return @{ Bmp = $bmp; G = $g }
}

function Save-Png($canvas, [string]$name) {
    $canvas.G.Dispose()
    $path = Join-Path $CardDir $name
    $canvas.Bmp.Save($path, [System.Drawing.Imaging.ImageFormat]::Png)
    $canvas.Bmp.Dispose()
    "  -> $name"
}

function Get-Font([int]$size, [bool]$bold = $true) {
    $style = if ($bold) { [System.Drawing.FontStyle]::Bold } else { [System.Drawing.FontStyle]::Regular }
    return New-Object System.Drawing.Font('Microsoft YaHei', [float]$size, $style, [System.Drawing.GraphicsUnit]::Pixel)
}

function Measure-Txt($g, [string]$text, $font) {
    return $g.MeasureString($text, $font, [System.Drawing.PointF]::new(0, 0), $TYPO)
}

function Draw-Txt($g, [string]$text, $font, $brush, [double]$x, [double]$y, $fmt = $null) {
    if ($null -eq $fmt) { $fmt = $TYPO }
    $g.DrawString($text, $font, $brush, [float]$x, [float]$y, $fmt)
}

# 在固定矩形内居中（水平 + 垂直），必须给布局矩形，否则 GDI+ 以文字自身为框等于不居中
function Draw-TxtC($g, [string]$text, $font, $brush, [double]$x, [double]$y, [double]$w, [double]$h) {
    $rect = New-Object System.Drawing.RectangleF([float]$x, [float]$y, [float]$w, [float]$h)
    $g.DrawString($text, $font, $brush, $rect, $CENTER)
}

# 竖直渐变底 + 顶部柔光
function Draw-Backdrop($g, [int]$w, [int]$h) {
    $rect = New-Object System.Drawing.Rectangle(0, 0, $w, $h)
    $lg = New-Object System.Drawing.Drawing2D.LinearGradientBrush($rect, [System.Drawing.Color]::FromArgb(255, 16, 19, 24), [System.Drawing.Color]::FromArgb(255, 5, 6, 9), [System.Drawing.Drawing2D.LinearGradientMode]::Vertical)
    $blend = New-Object System.Drawing.Drawing2D.ColorBlend(3)
    $blend.Colors    = @([System.Drawing.Color]::FromArgb(255, 16, 19, 24), $BG0, [System.Drawing.Color]::FromArgb(255, 4, 5, 7))
    $blend.Positions = @(0.0, 0.58, 1.0)
    $lg.InterpolationColors = $blend
    $g.FillRectangle($lg, $rect)
    $lg.Dispose()

    # 中央柔光（径向，椭圆越出画面外，边缘不可见）
    $gp = New-Object System.Drawing.Drawing2D.GraphicsPath
    $cx = $w / 2; $cy = $h * 0.34; $rx = $w * 0.95; $ry = $h * 1.05
    $gp.AddEllipse([float]($cx - $rx), [float]($cy - $ry), [float]($rx * 2), [float]($ry * 2))
    $pgb = New-Object System.Drawing.Drawing2D.PathGradientBrush($gp)
    $pgb.CenterColor   = [System.Drawing.Color]::FromArgb(19, 130, 148, 176)
    $pgb.SurroundColors = @([System.Drawing.Color]::FromArgb(0, 130, 148, 176))
    $pgb.CenterPoint = New-Object System.Drawing.PointF([float]$cx, [float]$cy)
    $g.FillPath($pgb, $gp)
    $pgb.Dispose(); $gp.Dispose()

    # 抖动噪点：消掉暗部渐变的同心环带（x264 会把环带放大成色块）
    if ($null -eq $script:NoiseBmp) {
        $rnd = New-Object System.Random(20261205)
        $nb = New-Object System.Drawing.Bitmap(256, 256, [System.Drawing.Imaging.PixelFormat]::Format32bppArgb)
        $r = New-Object System.Drawing.Rectangle(0, 0, 256, 256)
        $bd = $nb.LockBits($r, [System.Drawing.Imaging.ImageLockMode]::WriteOnly, [System.Drawing.Imaging.PixelFormat]::Format32bppArgb)
        $buf = New-Object byte[] ($bd.Stride * 256)
        for ($i = 0; $i -lt $buf.Length; $i += 4) {
            $v = $rnd.Next(0, 256)
            $buf[$i] = [byte]$v; $buf[$i + 1] = [byte]$v; $buf[$i + 2] = [byte]$v
            $buf[$i + 3] = [byte]$rnd.Next(0, 13)
        }
        [System.Runtime.InteropServices.Marshal]::Copy($buf, 0, $bd.Scan0, $buf.Length)
        $nb.UnlockBits($bd)
        $script:NoiseBmp = $nb
    }
    $srcR = New-Object System.Drawing.Rectangle(0, 0, 256, 256)
    for ($ty = 0; $ty -lt $h; $ty += 256) {
        for ($tx = 0; $tx -lt $w; $tx += 256) {
            $d = New-Object System.Drawing.Rectangle($tx, $ty, 256, 256)
            $g.DrawImage($script:NoiseBmp, $d, $srcR, [System.Drawing.GraphicsUnit]::Pixel)
        }
    }
}

# 圆角矩形路径
function New-RoundRect([double]$x, [double]$y, [double]$w, [double]$h, [double]$r) {
    $p = New-Object System.Drawing.Drawing2D.GraphicsPath
    $d = $r * 2
    $p.AddArc([float]$x, [float]$y, [float]$d, [float]$d, 180, 90)
    $p.AddArc([float]($x + $w - $d), [float]$y, [float]$d, [float]$d, 270, 90)
    $p.AddArc([float]($x + $w - $d), [float]($y + $h - $d), [float]$d, [float]$d, 0, 90)
    $p.AddArc([float]$x, [float]($y + $h - $d), [float]$d, [float]$d, 90, 90)
    $p.CloseFigure()
    return $p
}

# ============================================================
# 1) 统一背景板
# ============================================================
"生成 cards ..."
$c = New-Canvas $W $H $true
Draw-Backdrop $c.G $W $H
Save-Png $c 'bg-dark.png'

# ============================================================
# 2) 镜头 1：黑底动态字（三层累积图层，逐行淡入）
#    文案：一场辩论，缺的不是勇气，是对手。
# ============================================================
$L1 = '一场辩论，'
$L2 = '缺的不是勇气，'
$L3 = '是对手。'
$f1 = Get-Font 92; $f3 = Get-Font 150

# 先量宽度，求「整块」居中
$tmp = New-Canvas $W $H $false
$w1 = (Measure-Txt $tmp.G $L1 $f1).Width
$w2 = (Measure-Txt $tmp.G $L2 $f1).Width
$w3 = (Measure-Txt $tmp.G $L3 $f3).Width
$tmp.G.Dispose(); $tmp.Bmp.Dispose()
$blockW = [Math]::Max([Math]::Max($w1, $w2), $w3)
$X0 = [Math]::Round(($W - $blockW) / 2)
$RULE_Y = 356
$Y1 = 404
$Y2 = 530
$Y3 = 664

function Draw-Line1($g) {
    $b = New-Object System.Drawing.SolidBrush([System.Drawing.Color]::FromArgb(230, 233, 185, 73))
    $g.FillRectangle($b, [float]$X0, [float]$RULE_Y, [float]120, [float]3)
    $b.Dispose()
    $tb = New-Object System.Drawing.SolidBrush($TEXT)
    Draw-Txt $g $L1 $f1 $tb $X0 $Y1
    $tb.Dispose()
}
function Draw-Line2($g) {
    $tb = New-Object System.Drawing.SolidBrush($TEXT)
    Draw-Txt $g $L2 $f1 $tb $X0 $Y2
    $tb.Dispose()
}
function Draw-Line3($g) {
    $tb = New-Object System.Drawing.SolidBrush($ACCENT)
    Draw-Txt $g $L3 $f3 $tb $X0 $Y3
    $tb.Dispose()
}

# 累积层 a：细横线 + 第一行
$c = New-Canvas $W $H $false; Draw-Line1 $c.G; Save-Png $c 's1-a.png'
# 累积层 b：+ 第二行
$c = New-Canvas $W $H $false; Draw-Line1 $c.G; Draw-Line2 $c.G; Save-Png $c 's1-b.png'
# 累积层 c：+ 第三行
$c = New-Canvas $W $H $false; Draw-Line1 $c.G; Draw-Line2 $c.G; Draw-Line3 $c.G; Save-Png $c 's1-c.png'

# 预览合成（静态检查排版）
$pv = New-Canvas $W $H $true
Draw-Backdrop $pv.G $W $H
$lay = [System.Drawing.Image]::FromFile((Join-Path $CardDir 's1-c.png'))
$pv.G.DrawImage($lay, 0, 0); $lay.Dispose()
Save-Png $pv 'preview-s1.png'

# ============================================================
# 3) 镜头 4：品牌落版
# ============================================================
$BRAND = '思弈阁'
$SERIF = 'Lyceum'
$SUB   = 'AI 4v4 辩论训练平台'
$fb1 = Get-Font 150; $fb2 = Get-Font 76; $fb3 = Get-Font 46 $false

$c = New-Canvas $W $H $true
Draw-Backdrop $c.G $W $H

$m1 = Measure-Txt $c.G $BRAND $fb1
$m2 = Measure-Txt $c.G $SERIF $fb2
$gap = 34
$lockW = $m1.Width + $gap + $m2.Width
$lx = ($W - $lockW) / 2

# 基线对齐：中文大字号基线与英文基线拉齐
$baseY = 560.0
$y1 = $baseY - 0.855 * 150
$y2 = $baseY - 0.855 * 76

# 顶部细横线
$bAcc = New-Object System.Drawing.SolidBrush([System.Drawing.Color]::FromArgb(235, 233, 185, 73))
$c.G.FillRectangle($bAcc, [float](($W - 88) / 2), [float]382, [float]88, [float]3)

$tb = New-Object System.Drawing.SolidBrush($TEXT)
Draw-Txt $c.G $BRAND $fb1 $tb $lx $y1
$tb.Dispose()
$db = New-Object System.Drawing.SolidBrush($DIM)
Draw-Txt $c.G $SERIF $fb2 $db ([double]($lx + $m1.Width + $gap)) $y2
$db.Dispose()

# 分隔发丝线
$hb = New-Object System.Drawing.SolidBrush([System.Drawing.Color]::FromArgb(38, 255, 255, 255))
$c.G.FillRectangle($hb, [float](($W - 560) / 2), [float]666, [float]560, [float]1)

$sb = New-Object System.Drawing.SolidBrush($DIM)
Draw-TxtC $c.G $SUB $fb3 $sb 0 690 $W 96
$sb.Dispose()
$bAcc.Dispose()
Save-Png $c 's4-brand.png'

# ============================================================
# 4) 字幕条（透明 1920x96，落在画面下方字幕带内）
# ============================================================
$fsub = Get-Font 46
$subs = [ordered]@{
    'sub-02.png' = '想练辩论，却找不到对手。'
    'sub-03.png' = '打完一场，也不知道哪里输了。'
    'sub-05.png' = '你开口，它接得住。'
}
foreach ($k in $subs.Keys) {
    $c = New-Canvas $W $BAND_H $false
    $tb = New-Object System.Drawing.SolidBrush($TEXT)
    Draw-TxtC $c.G $subs[$k] $fsub $tb 0 0 $W $BAND_H
    $tb.Dispose()
    Save-Png $c $k
}

# ============================================================
# 5) 镜头 3：match.png + 「抓到了吗」行高亮（源分辨率烘焙，随推镜一起缩放）
# ============================================================
$src = Join-Path $Root 'docs\images\match.png'
$img = [System.Drawing.Image]::FromFile($src)
$bmp = New-Object System.Drawing.Bitmap($img.Width, $img.Height, [System.Drawing.Imaging.PixelFormat]::Format32bppArgb)
$g2 = [System.Drawing.Graphics]::FromImage($bmp)
$g2.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::AntiAlias
$g2.DrawImage($img, 0, 0, $img.Width, $img.Height)

# 该行（琥珀色「抓到了吗」提示条）在 1440x1000 中的范围
$rx = 220; $ry = 624; $rw = 892; $rh = 132
# 外发光
for ($i = 6; $i -ge 1; $i--) {
    $a = [int](10 + (7 - $i) * 4)
    $pen = New-Object System.Drawing.Pen([System.Drawing.Color]::FromArgb($a, 233, 185, 73), [float]($i * 4))
    $rp = New-RoundRect ($rx - $i * 3) ($ry - $i * 3) ($rw + $i * 6) ($rh + $i * 6) (14 + $i * 3)
    $g2.DrawPath($pen, $rp); $pen.Dispose(); $rp.Dispose()
}
# 主描边 + 下划线
$penMain = New-Object System.Drawing.Pen([System.Drawing.Color]::FromArgb(235, 233, 185, 73), [float]3.5)
$rpMain = New-RoundRect $rx $ry $rw $rh 14
$g2.DrawPath($penMain, $rpMain)
$brushAcc = New-Object System.Drawing.SolidBrush([System.Drawing.Color]::FromArgb(235, 233, 185, 73))
$g2.FillRectangle($brushAcc, [float]248, [float]684, [float]300, [float]5)
$penMain.Dispose(); $rpMain.Dispose(); $brushAcc.Dispose()
$g2.Dispose(); $img.Dispose()
$bmp.Save((Join-Path $CardDir 'hl-match.png'), [System.Drawing.Imaging.ImageFormat]::Png)
$bmp.Dispose()
"  -> hl-match.png"

# ============================================================
# 6) 镜头 5：skin-match-chamber.png + AI 气泡高亮
# ============================================================
$src = Join-Path $Root 'docs\mockups\shots\skin-match-chamber.png'
$img = [System.Drawing.Image]::FromFile($src)
$bmp = New-Object System.Drawing.Bitmap($img.Width, $img.Height, [System.Drawing.Imaging.PixelFormat]::Format32bppArgb)
$g2 = [System.Drawing.Graphics]::FromImage($bmp)
$g2.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::AntiAlias
$g2.DrawImage($img, 0, 0, $img.Width, $img.Height)

$bx = 232; $by = 176; $bw = 623; $bh = 190
for ($i = 5; $i -ge 1; $i--) {
    $a = [int](6 + (6 - $i) * 3)
    $pen = New-Object System.Drawing.Pen([System.Drawing.Color]::FromArgb($a, 233, 185, 73), [float]($i * 3))
    $rp = New-RoundRect ($bx - $i * 2) ($by - $i * 2) ($bw + $i * 4) ($bh + $i * 4) (12 + $i * 2)
    $g2.DrawPath($pen, $rp); $pen.Dispose(); $rp.Dispose()
}
$penMain = New-Object System.Drawing.Pen([System.Drawing.Color]::FromArgb(220, 233, 185, 73), [float]3)
$rpMain = New-RoundRect $bx $by $bw $bh 12
$g2.DrawPath($penMain, $rpMain)
$penMain.Dispose(); $rpMain.Dispose()
$g2.Dispose(); $img.Dispose()
$bmp.Save((Join-Path $CardDir 'hl-bubble.png'), [System.Drawing.Imaging.ImageFormat]::Png)
$bmp.Dispose()
"  -> hl-bubble.png"

# ============================================================
# 7) 封面 1920x1080
# ============================================================
$c = New-Canvas $W $H $true
Draw-Backdrop $c.G $W $H

# 右侧对局截图
$shot = [System.Drawing.Image]::FromFile((Join-Path $Root 'docs\images\match.png'))
$sw = 960; $sh = [int]($shot.Height * $sw / $shot.Width)   # 1440x1000 -> 960x666
$sx = 880; $sy = [int](($H - $sh) / 2)
# 阴影
$shb = New-Object System.Drawing.SolidBrush([System.Drawing.Color]::FromArgb(90, 0, 0, 0))
for ($i = 26; $i -ge 1; $i -= 2) {
    $gx = $sx - $i + 6; $gy = $sy - $i + 10
    $rr = New-RoundRect $gx $gy ($sw + $i * 2) ($sh + $i * 2) (16 + $i)
    $c.G.FillPath($shb, $rr); $rr.Dispose()
}
$shb.Dispose()
# 圆角裁切贴图
$clipPath = New-RoundRect $sx $sy $sw $sh 12
$c.G.SetClip($clipPath)
$c.G.DrawImage($shot, $sx, $sy, $sw, $sh)
$c.G.ResetClip()
$border = New-Object System.Drawing.Pen([System.Drawing.Color]::FromArgb(46, 255, 255, 255), [float]1.5)
$c.G.DrawPath($border, $clipPath)
$border.Dispose(); $clipPath.Dispose(); $shot.Dispose()

# 左侧文案块
$fC1 = Get-Font 118; $fC2 = Get-Font 62; $fC3 = Get-Font 40 $false; $fC4 = Get-Font 34 $false
$cx = 132
$c.G.FillRectangle((New-Object System.Drawing.SolidBrush([System.Drawing.Color]::FromArgb(235, 233, 185, 73))), [float]$cx, [float]286, [float]80, [float]3)
$tb = New-Object System.Drawing.SolidBrush($TEXT)
Draw-Txt $c.G $BRAND $fC1 $tb $cx 318
$tb.Dispose()
$dm = New-Object System.Drawing.SolidBrush($DIM)
Draw-Txt $c.G $SERIF $fC2 $dm ($cx + 6) 470
$dm.Dispose()
$c.G.FillRectangle((New-Object System.Drawing.SolidBrush([System.Drawing.Color]::FromArgb(38, 255, 255, 255))), [float]$cx, [float]592, [float]420, [float]1)
$sb2 = New-Object System.Drawing.SolidBrush([System.Drawing.Color]::FromArgb(255, 200, 205, 212))
Draw-Txt $c.G 'AI 4v4 辩论训练平台' $fC3 $sb2 $cx 626
$sb2.Dispose()
$sb3 = New-Object System.Drawing.SolidBrush([System.Drawing.Color]::FromArgb(255, 138, 146, 155))
Draw-Txt $c.G '把 AI 放进真实赛制，让每一次开口都可复盘。' $fC4 $sb3 $cx 702
$sb3.Dispose()
$c.G.Dispose(); $c.Bmp.Save((Join-Path $Root 'media\out\teaser\cover.png'), [System.Drawing.Imaging.ImageFormat]::Png); $c.Bmp.Dispose(); '  -> cover.png (teaser/cover.png)'

"完成。"
Get-ChildItem $CardDir -Filter *.png | Select-Object Name, Length | Format-Table -AutoSize
