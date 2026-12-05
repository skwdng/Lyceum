<#
  思弈阁 Lyceum — 15 秒样片渲染
  分 5 段各自编码（每段 3.0s / 90 帧 / 1920x1080@30），段间用 0.15s+0.15s = 0.3s 白闪，
  再用 concat 拼成 15.0s，最后与旁白混音并做收尾淡黑。

  用法：powershell -NoProfile -ExecutionPolicy Bypass -File scripts\video\render-teaser.ps1
#>
$ErrorActionPreference = 'Stop'

$Root   = 'D:\siyige'
$Cards  = Join-Path $Root 'media\out\teaser\cards'
$Build  = Join-Path $Root 'media\out\teaser\build'
$OutDir = Join-Path $Root 'media\out\teaser'
New-Item -ItemType Directory -Force -Path $Build, $OutDir | Out-Null

$W = 1920; $H = 1080; $SHOT_H = 984; $FPS = 30
$ENC = @('-c:v','libx264','-pix_fmt','yuv420p','-preset','medium','-crf','15','-g','60','-bf','2')

function F([string]$name) { Join-Path $Cards $name }
function Run([string[]]$argv) {
    & ffmpeg -y -hide_banner -loglevel error @argv
    if ($LASTEXITCODE -ne 0) { throw "ffmpeg 失败: $($argv -join ' ')" }
}

# ---------- 公共：白闪头尾 ----------
$FLASH = 'fade=t=in:st=0:d=0.15:color=white,fade=t=out:st=2.85:d=0.15:color=white'

# ============================================================
# 段 1  0.0–3.0s  黑底动态字，逐行出现
# ============================================================
"seg1 ..."
$fc = @'
[0:v]scale=1920:1080,setsar=1,fps=30[b];
[1:v]format=rgba,fade=t=in:st=0.18:d=0.34:alpha=1[l1];
[2:v]format=rgba,fade=t=in:st=0.72:d=0.34:alpha=1[l2];
[3:v]format=rgba,fade=t=in:st=1.26:d=0.34:alpha=1[l3];
[b][l1]overlay=0:0:format=auto[o1];
[o1][l2]overlay=0:0:format=auto[o2];
[o2][l3]overlay=0:0:format=auto[o3];
[o3]fade=t=in:st=0:d=0.22,fade=t=out:st=2.85:d=0.15:color=white,format=yuv420p[v]
'@
Run (@(
  '-loop','1','-framerate','30','-t','3','-i',(F 'bg-dark.png'),
  '-loop','1','-framerate','30','-t','3','-i',(F 's1-a.png'),
  '-loop','1','-framerate','30','-t','3','-i',(F 's1-b.png'),
  '-loop','1','-framerate','30','-t','3','-i',(F 's1-c.png'),
  '-filter_complex',$fc,'-map','[v]','-t','3','-r','30'
) + $ENC + @((Join-Path $Build 'seg1.mp4')))

# ============================================================
# 段 2  3.0–6.0s  三张产品截图快切（各 1.0s，推镜）
# ============================================================
"seg2 ..."
$fc = @'
[0:v]scale=1920:-2:flags=lanczos,crop=1920:984:0:0,zoompan=z=1+0.05*on/30:x=iw/2-(iw/zoom/2):y=ih/2-(ih/zoom/2):d=30:s=1920x984:fps=30,setsar=1,format=yuv420p[c0];
[1:v]scale=1920:-2:flags=lanczos,crop=1920:984:0:0,zoompan=z=1+0.05*on/30:x=iw/2-(iw/zoom/2):y=ih/2-(ih/zoom/2):d=30:s=1920x984:fps=30,setsar=1,format=yuv420p[c1];
[2:v]split=2[mb][mf];
[mb]scale=1920:984:force_original_aspect_ratio=increase,crop=1920:984,gblur=sigma=42,eq=brightness=-0.12:saturation=-0.25[bgz];
[mf]scale=-2:900[phz];
[bgz][phz]overlay=(W-w)/2:(H-h)/2,setsar=1,zoompan=z=1+0.03*on/30:x=iw/2-(iw/zoom/2):y=ih/2-(ih/zoom/2):d=30:s=1920x984:fps=30,format=yuv420p[c2];
[c0][c1][c2]concat=n=3:v=1:a=0[cat];
[cat]pad=1920:1080:0:0:color=0x08090B[pd];
[pd][3:v]overlay=0:984:format=auto[o];
[o]fade=t=in:st=0:d=0.15:color=white,fade=t=out:st=2.85:d=0.15:color=white,format=yuv420p[v]
'@
Run (@(
  '-i',(Join-Path $Root 'docs\mockups\shots\topics-prod-1440.png'),
  '-i',(Join-Path $Root 'docs\mockups\shots\skin-match-paper.png'),
  '-i',(Join-Path $Root 'docs\mockups\shots\mobile-match.png'),
  '-i',(F 'sub-02.png'),
  '-filter_complex',$fc,'-map','[v]','-t','3','-r','30'
) + $ENC + @((Join-Path $Build 'seg2.mp4')))

# ============================================================
# 段 3  6.0–9.0s  复盘/对局截图推镜 + 高亮线渐入
# ============================================================
"seg3 ..."
$Z3 = 'zoompan=z=1+0.055*on/90:x=iw/2-(iw/zoom/2):y=ih*0.80-(ih/zoom*0.80):d=90:s=1920x984:fps=30'
$fc = @"
[0:v]scale=1920:-2:flags=lanczos,crop=1920:984:0:0,$Z3,setsar=1,format=yuv420p[a];
[1:v]scale=1920:-2:flags=lanczos,crop=1920:984:0:0,$Z3,setsar=1,format=rgba,fade=t=in:st=1.35:d=0.55:alpha=1[b];
[a][b]overlay=0:0:format=auto[o];
[o]pad=1920:1080:0:0:color=0x08090B[pd];
[pd][2:v]overlay=0:984:format=auto[o2];
[o2]fade=t=in:st=0:d=0.15:color=white,fade=t=out:st=2.85:d=0.15:color=white,format=yuv420p[v]
"@
Run (@(
  '-i',(Join-Path $Root 'docs\images\match.png'),
  '-i',(F 'hl-match.png'),
  '-i',(F 'sub-03.png'),
  '-filter_complex',$fc,'-map','[v]','-t','3','-r','30'
) + $ENC + @((Join-Path $Build 'seg3.mp4')))

# ============================================================
# 段 4  9.0–12.0s  品牌落版（白闪入场）
# ============================================================
"seg4 ..."
$fc = @'
[0:v]scale=1920:1080,setsar=1,zoompan=z=1+0.018*on/90:x=iw/2-(iw/zoom/2):y=ih/2-(ih/zoom/2):d=90:s=1920x1080:fps=30,format=yuv420p,fade=t=in:st=0:d=0.15:color=white,fade=t=out:st=2.85:d=0.15:color=white[v]
'@
Run (@(
  '-i',(F 's4-brand.png'),
  '-filter_complex',$fc,'-map','[v]','-t','3','-r','30'
) + $ENC + @((Join-Path $Build 'seg4.mp4')))

# ============================================================
# 段 5  12.0–15.0s  对局页 + AI 气泡高亮 + 字幕
# ============================================================
"seg5 ..."
$Z5 = 'zoompan=z=1+0.06*on/90:x=iw*0.41-(iw/zoom*0.41):y=ih*0.41-(ih/zoom*0.41):d=90:s=1920x984:fps=30'
$fc = @"
[0:v]scale=1920:-2:flags=lanczos,crop=1920:984:0:0,$Z5,setsar=1,format=yuv420p[a];
[1:v]scale=1920:-2:flags=lanczos,crop=1920:984:0:0,$Z5,setsar=1,format=rgba,fade=t=in:st=0.85:d=0.55:alpha=1[b];
[a][b]overlay=0:0:format=auto[o];
[o]pad=1920:1080:0:0:color=0x08090B[pd];
[pd][2:v]overlay=0:984:format=auto[o2];
[o2]fade=t=in:st=0:d=0.15:color=white,format=yuv420p[v]
"@
Run (@(
  '-i',(Join-Path $Root 'docs\mockups\shots\skin-match-chamber.png'),
  '-i',(F 'hl-bubble.png'),
  '-i',(F 'sub-05.png'),
  '-filter_complex',$fc,'-map','[v]','-t','3','-r','30'
) + $ENC + @((Join-Path $Build 'seg5.mp4')))

# ============================================================
# 旁白混音
# ============================================================
"audio ..."
$a = Join-Path $Build 'voice-mix.wav'
$fc = @'
[0:a]atrim=0:3.30,asetpts=PTS-STARTPTS,aresample=48000,aformat=sample_fmts=fltp:channel_layouts=mono,pan=stereo|c0=c0|c1=c0,adelay=450:all=1,volume=1.0[v1];
[1:a]atrim=0:2.70,asetpts=PTS-STARTPTS,aresample=48000,aformat=sample_fmts=fltp:channel_layouts=mono,pan=stereo|c0=c0|c1=c0,adelay=3300:all=1,volume=1.0[v2];
[2:a]atrim=0:2.85,asetpts=PTS-STARTPTS,aresample=48000,aformat=sample_fmts=fltp:channel_layouts=mono,pan=stereo|c0=c0|c1=c0,adelay=6150:all=1,volume=1.0[v3];
[3:a]atrim=0:1.90,asetpts=PTS-STARTPTS,aresample=48000,aformat=sample_fmts=fltp:channel_layouts=mono,pan=stereo|c0=c0|c1=c0,adelay=12250:all=1,volume=1.0[v4];
[v1][v2][v3][v4]amix=inputs=4:duration=longest:normalize=0[mx];
[mx]apad=whole_dur=15,atrim=0:15,afade=t=in:st=0:d=0.30,afade=t=out:st=14.50:d=0.50,loudnorm=I=-13.5:TP=-1.5:LRA=11[a]
'@
Run (@(
  '-i',(Join-Path $Build 'v1-fit.wav'),
  '-i',(Join-Path $Build 'v2-fit.wav'),
  '-i',(Join-Path $Build 'v3-fit.wav'),
  '-i',(Join-Path $Build 'v4-fit.wav'),
  '-filter_complex',$fc,'-map','[a]','-ar','48000','-ac','2','-t','15'
) + @('-c:a','pcm_s16le') + @($a))

# ============================================================
# 拼接 + 终混
# ============================================================
"concat ..."
$list = Join-Path $Build 'concat.txt'
$lines = @('seg1','seg2','seg3','seg4','seg5') | ForEach-Object { "file '$(Join-Path $Build ($_ + '.mp4'))'" -replace '\\','/' }
Set-Content -Path $list -Value $lines -Encoding ASCII

$final = Join-Path $OutDir 'teaser-15s.mp4'
Run (@(
  '-f','concat','-safe','0','-i',$list,
  '-i',$a,
  '-filter_complex','[0:v]fade=t=out:st=14.72:d=0.28,format=yuv420p[v]',
  '-map','[v]','-map','1:a',
  '-c:v','libx264','-pix_fmt','yuv420p','-crf','18','-preset','slow','-r','30',
  '-c:a','aac','-b:a','128k','-ar','48000','-ac','2',
  '-movflags','+faststart','-t','15'
) + @($final))

"OK -> $final"
& ffprobe -v error -show_entries format=duration,size -show_entries stream=codec_name,width,height,r_frame_rate,nb_frames -of default=nw=1 $final
