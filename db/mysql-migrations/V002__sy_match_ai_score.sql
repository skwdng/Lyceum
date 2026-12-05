-- V002：sy_match 增加终局双裁判评分字段
-- 幂等：MySQL 8 不支持 ADD COLUMN IF NOT EXISTS，用 information_schema 判断后再执行。
SET @sql := IF((SELECT COUNT(*) FROM information_schema.columns
  WHERE table_schema=DATABASE() AND table_name='sy_match' AND column_name='score_status')=0,
  'ALTER TABLE sy_match ADD COLUMN score_status varchar(16) DEFAULT ''READY''', 'SELECT 1');
PREPARE s FROM @sql; EXECUTE s; DEALLOCATE PREPARE s;

SET @sql := IF((SELECT COUNT(*) FROM information_schema.columns
  WHERE table_schema=DATABASE() AND table_name='sy_match' AND column_name='ai_score')=0,
  'ALTER TABLE sy_match ADD COLUMN ai_score int NULL', 'SELECT 1');
PREPARE s FROM @sql; EXECUTE s; DEALLOCATE PREPARE s;

SET @sql := IF((SELECT COUNT(*) FROM information_schema.columns
  WHERE table_schema=DATABASE() AND table_name='sy_match' AND column_name='ai_judges_json')=0,
  'ALTER TABLE sy_match ADD COLUMN ai_judges_json text NULL', 'SELECT 1');
PREPARE s FROM @sql; EXECUTE s; DEALLOCATE PREPARE s;

SET @sql := IF((SELECT COUNT(*) FROM information_schema.columns
  WHERE table_schema=DATABASE() AND table_name='sy_match' AND column_name='scored_at')=0,
  'ALTER TABLE sy_match ADD COLUMN scored_at timestamp NULL', 'SELECT 1');
PREPARE s FROM @sql; EXECUTE s; DEALLOCATE PREPARE s;
