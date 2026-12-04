-- V001：sy_user 增加 phone（2026-11-28 注册必填）
-- 幂等：MySQL 8 不支持 ADD COLUMN IF NOT EXISTS，用 information_schema 判断后再执行。

SET @has_col := (
  SELECT COUNT(*) FROM information_schema.columns
   WHERE table_schema = DATABASE() AND table_name = 'sy_user' AND column_name = 'phone'
);
SET @sql := IF(@has_col = 0,
  'ALTER TABLE sy_user ADD COLUMN phone varchar(20) DEFAULT NULL',
  'SELECT 1');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @has_idx := (
  SELECT COUNT(*) FROM information_schema.statistics
   WHERE table_schema = DATABASE() AND table_name = 'sy_user' AND index_name = 'ux_user_phone'
);
SET @sql := IF(@has_idx = 0,
  'CREATE UNIQUE INDEX ux_user_phone ON sy_user(phone)',
  'SELECT 1');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;
