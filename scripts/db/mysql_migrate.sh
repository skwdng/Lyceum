#!/bin/bash
# 轻量 MySQL 迁移器（Flyway 之前的过渡方案）
#
# 用法：
#   bash scripts/db/mysql_migrate.sh                 # 应用 db/mysql-migrations 下未执行的脚本
#   DB=siyige MYSQL="mysql -uroot" bash ...          # 覆盖库名/客户端命令
#
# 规则：
#   · 迁移文件按文件名排序执行（V001__xxx.sql）；
#   · 执行过的版本记录在 sy_schema_migration(version, applied_at)；
#   · 每个文件必须自己保证幂等（MySQL 8 没有 ADD COLUMN IF NOT EXISTS，用 information_schema 判断）；
#   · 只允许在 MySQL 上用；H2 单测不走这里。
set -euo pipefail

DB=${DB:-siyige}
MYSQL=${MYSQL:-mysql -uroot}
DIR=${DIR:-$(cd "$(dirname "$0")/../../db/mysql-migrations" && pwd)}

$MYSQL "$DB" -e "create table if not exists sy_schema_migration (
  version varchar(64) primary key,
  applied_at timestamp default current_timestamp
) engine=InnoDB default charset=utf8mb4;"

for f in "$DIR"/V*.sql; do
  [ -e "$f" ] || continue
  version=$(basename "$f" .sql)
  applied=$($MYSQL -N -B "$DB" -e "select count(*) from sy_schema_migration where version='$version';")
  if [ "$applied" != "0" ]; then
    echo "skip  $version"
    continue
  fi
  echo "apply $version"
  $MYSQL "$DB" < "$f"
  $MYSQL "$DB" -e "insert into sy_schema_migration(version) values('$version');"
done

echo "done. applied:"
$MYSQL -N -B "$DB" -e "select version, applied_at from sy_schema_migration order by version;"
