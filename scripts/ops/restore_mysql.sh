#!/usr/bin/env bash
# 备份恢复演练：把一份 mysqldump 产物恢复到临时库，逐表比对行数，然后删掉临时库。
#
# 用法：
#   DUMP=/opt/siyige/backups/siyige-2026-12-01-0320.sql.gz bash scripts/ops/restore_mysql.sh
#   DUMP=... SRC_DB=siyige DRILL_DB=siyige_restore_drill MYSQL_ARGS='-uroot' bash scripts/ops/restore_mysql.sh
#   DUMP=... bash scripts/ops/restore_mysql.sh -v      # 逐表打印行数
#
# 保证：
#   · 只在 DRILL_DB（默认 siyige_restore_drill）里写；对 SRC_DB 只做 SELECT count(*)
#   · DRILL_DB 名字不以 siyige_ 开头、或与 SRC_DB 相同 → 直接拒绝执行
#   · 任何一步失败都以非 0 退出；临时库由 trap 兜底删除（失败也清理）
#
# 退出码：0 = 恢复成功且行数一致；1 = 任一环节失败 / 行数不一致；2 = 参数或环境不合格
set -u
set -o pipefail

VERBOSE=0
for a in "$@"; do
  case "$a" in
    -v|--verbose) VERBOSE=1 ;;
    -h|--help) sed -n '2,20p' "$0"; exit 0 ;;
    *) echo "未知参数：$a（只支持 -v）" >&2; exit 2 ;;
  esac
done

DUMP="${DUMP:-}"
SRC_DB="${SRC_DB:-siyige}"
DRILL_DB="${DRILL_DB:-siyige_restore_drill}"
MYSQL_ARGS="${MYSQL_ARGS:--uroot}"     # root 走 unix socket 免密；远程/带密码时传 '-h127.0.0.1 -P3308 -uuser -pPASS'
MIN_DUMP_BYTES="${MIN_DUMP_BYTES:-10240}"

say() { printf '%s\n' "$*"; }
err() { printf '[FAIL] %s\n' "$*" >&2; }

# ---------- 参数与环境校验 ----------

if [ -z "$DUMP" ]; then
  err "必须用 DUMP=... 指定 dump 文件（.sql 或 .sql.gz）"
  exit 2
fi
if [ ! -f "$DUMP" ]; then
  err "dump 不存在：$DUMP"
  exit 2
fi
if [ "$DRILL_DB" = "$SRC_DB" ]; then
  err "DRILL_DB 不能等于 SRC_DB（$SRC_DB）——拒绝在有数据的生产库上恢复"
  exit 2
fi
case "$DRILL_DB" in
  siyige_*) : ;;
  *) err "DRILL_DB 必须以 siyige_ 开头（当前 $DRILL_DB），避免误删无关库"; exit 2 ;;
esac
case "$DRILL_DB" in
  mysql|sys|information_schema|performance_schema)
    err "DRILL_DB=$DRILL_DB 是系统库，拒绝"; exit 2 ;;
esac

# shellcheck disable=SC2206
MYSQL=(mysql $MYSQL_ARGS)
command -v "${MYSQL[0]}" >/dev/null 2>&1 || { err "找不到 mysql 客户端"; exit 2; }

q() { "${MYSQL[@]}" -N -B -e "$1" 2>/dev/null; }
say_sql() { "${MYSQL[@]}" -N -B -e "$1"; }

if ! q "select 1" >/dev/null; then
  err "连不上 MySQL（MYSQL_ARGS='$MYSQL_ARGS'）"
  exit 2
fi
if [ "$(q "select count(*) from information_schema.schemata where schema_name='$SRC_DB'")" != "1" ]; then
  err "源库 $SRC_DB 不存在，无法做行数比对"
  exit 2
fi

# ---------- 清理兜底 ----------

CREATED=0
cleanup() {
  local rc=$?
  if [ "$CREATED" = "1" ]; then
    if "${MYSQL[@]}" -e "drop database if exists \`$DRILL_DB\`" >/dev/null 2>&1; then
      local still
      still=$(q "select count(*) from information_schema.schemata where schema_name='$DRILL_DB'")
      if [ "$still" = "0" ]; then
        say "[cleanup] dropped $DRILL_DB（已确认不存在）"
      else
        say "[cleanup] ! drop 后 $DRILL_DB 仍然存在"
        rc=1
      fi
    else
      say "[cleanup] ! drop database $DRILL_DB 失败，请手工删除"
      rc=1
    fi
  fi
  if [ "$rc" -ne 0 ]; then
    say "[result] FAILED（退出码 $rc）"
  fi
  exit "$rc"
}
trap cleanup EXIT

# ---------- 1. dump 体检 ----------

dump_bytes=$(stat -c %s "$DUMP" 2>/dev/null || wc -c <"$DUMP")
case "$DUMP" in
  *.gz) DECOMP="gzip -dc" ;;
  *)    DECOMP="cat" ;;
esac

say "=== 备份恢复演练 $(date '+%F %T') ==="
say "[dump]   $DUMP"
say "[dump]   $(awk -v b="$dump_bytes" 'BEGIN{printf "%.1f KiB (%d B)", b/1024, b}')"

raw_bytes=$($DECOMP "$DUMP" | wc -c)
if [ "${raw_bytes:-0}" -lt "$MIN_DUMP_BYTES" ]; then
  err "解压后只有 ${raw_bytes}B（< ${MIN_DUMP_BYTES}B），疑似空备份，拒绝恢复"
  exit 1
fi

# 空备份守卫：必须含建表语句
table_stmts=$($DECOMP "$DUMP" | grep -c 'CREATE TABLE' || true)
if [ "${table_stmts:-0}" -lt 1 ]; then
  err "dump 里没有 CREATE TABLE —— 这是一份空备份，拒绝恢复"
  exit 1
fi
say "[dump]   解压 $(awk -v b="$raw_bytes" 'BEGIN{printf "%.1f KiB", b/1024}')，CREATE TABLE ${table_stmts} 条"

# ---------- 2. 建临时库 ----------

if [ "$(q "select count(*) from information_schema.schemata where schema_name='$DRILL_DB'")" = "1" ]; then
  say "[create] $DRILL_DB 已存在（上次演练残留），先删掉"
  "${MYSQL[@]}" -e "drop database \`$DRILL_DB\`" || { err "删除残留库失败"; exit 1; }
fi
CREATED=1
"${MYSQL[@]}" -e "create database \`$DRILL_DB\` character set utf8mb4 collate utf8mb4_0900_ai_ci" || {
  err "create database $DRILL_DB 失败"; exit 1;
}
say "[create] $DRILL_DB（utf8mb4_0900_ai_ci）"

# ---------- 3. 导入 ----------

import_start=$(date +%s%N)
if ! $DECOMP "$DUMP" | "${MYSQL[@]}" "$DRILL_DB"; then
  err "导入失败（$DECOMP $DUMP | mysql $DRILL_DB）"
  exit 1
fi
import_ms=$(( ( $(date +%s%N) - import_start ) / 1000000 ))
say "[import] 完成，耗时 $(awk -v m="$import_ms" 'BEGIN{printf "%.1fs (%d ms)", m/1000, m}')"

# ---------- 4. 逐表比对 ----------

mapfile -t tables < <(q "select table_name from information_schema.tables where table_schema='$SRC_DB' and table_type='BASE TABLE' order by table_name")
src_tables=${#tables[@]}
if [ "$src_tables" -eq 0 ]; then
  err "源库 $SRC_DB 没有表"
  exit 1
fi
drill_tables=$(q "select count(*) from information_schema.tables where table_schema='$DRILL_DB' and table_type='BASE TABLE'")
say "[tables] source=$src_tables drill=$drill_tables"

mismatch=0
missing=0
total_src=0
total_drill=0
detail=""

for t in "${tables[@]}"; do
  s=$(q "select count(*) from \`$SRC_DB\`.\`$t\`")
  d=$(q "select count(*) from \`$DRILL_DB\`.\`$t\`")
  s=${s:-ERR}; d=${d:-ERR}
  if [ "$s" = "$d" ]; then
    [ "$VERBOSE" = "1" ] && say "  ok   $t  $s"
    case "$s" in ''|*[!0-9]*) ;; *) total_src=$((total_src + s)); total_drill=$((total_drill + d)) ;; esac
  else
    case "$s" in ''|*[!0-9]*) s_txt="(读不到)" ;; *) s_txt=$s; total_src=$((total_src + s)) ;; esac
    case "$d" in ''|*[!0-9]*) d_txt="(读不到)"; missing=$((missing + 1)) ;; *) d_txt=$d; total_drill=$((total_drill + d)) ;; esac
    if [ "$d_txt" = "(读不到)" ]; then
      say "  DIFF $t  source=$s_txt drill=<表不存在>"
    else
      say "  DIFF $t  source=$s_txt drill=$d_txt"
    fi
    detail="$detail $t($s_txt/$d_txt)"
    mismatch=$((mismatch + 1))
  fi
done

say "[rows]   source=$total_src drill=$total_drill"
if [ "$mismatch" -eq 0 ] && [ "$missing" -eq 0 ] && [ "$drill_tables" = "$src_tables" ]; then
  say "[compare] 行数一致 $src_tables/$src_tables 张表"
  RESULT=OK
else
  say "[compare] 不一致：$mismatch 张表有差异（$detail）"
  RESULT=DIFF
fi

# 导入耗时 + 比对耗时合计
total_ms=$(( ( $(date +%s%N) - import_start ) / 1000000 ))
say "[timing] 导入+比对 $(awk -v m="$total_ms" 'BEGIN{printf "%.1fs", m/1000}')"

if [ "$RESULT" != "OK" ]; then
  say "[result] tables=$src_tables / rows 不一致 —— 这份 dump 不能当恢复依据"
  exit 1
fi

say "[result] tables=$src_tables / 行数一致 / 待清理"
say "=== 演练成功 ==="
exit 0
