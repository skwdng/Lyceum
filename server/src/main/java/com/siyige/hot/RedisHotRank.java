package com.siyige.hot;

import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.data.redis.core.StringRedisTemplate;
import org.springframework.data.redis.core.ZSetOperations;
import org.springframework.stereotype.Component;

import java.time.Duration;
import java.time.LocalDate;
import java.util.AbstractMap;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.Set;

/**
 * 热辩榜的 Redis ZSET 实现。
 *
 * <p>key 按天分桶（{@code sy:hot:debate:yyyy-MM-dd}），首次访问灌演示初始热度；
 * TTL 2 天，避免历史 key 永久堆积。所有方法都走 {@code opsForZSet()}：
 * zincrby / zscore / reverseRangeWithScores / reverseRank / zCard。
 *
 * <p>Redis 不可用时这里不做静默降级：启动期已有 Redis 自检；
 * 单测/本地无 Redis 走 {@link HotRank.MemoryHotRank}。
 */
@Component
@ConditionalOnProperty(name = "siyige.redis.enabled", havingValue = "true", matchIfMissing = true)
public class RedisHotRank implements HotRank {

    private static final String PREFIX = "sy:hot:debate:";
    private final StringRedisTemplate redis;
    private volatile String seededDate;

    public RedisHotRank(StringRedisTemplate redis) {
        this.redis = redis;
    }

    private ZSetOperations<String, String> z() {
        return redis.opsForZSet();
    }

    @Override
    public double zincrby(String member, double delta) {
        ensureSeed();
        Double v = z().incrementScore(key(), member, delta);
        return v == null ? delta : v;
    }

    @Override
    public double zscore(String member) {
        ensureSeed();
        Double v = z().score(key(), member);
        return v == null ? 0.0 : v;
    }

    @Override
    public List<Map.Entry<String, Double>> zrevrangeWithScores(int start, int stop) {
        ensureSeed();
        Set<ZSetOperations.TypedTuple<String>> set = z().reverseRangeWithScores(key(), start, stop);
        if (set == null) return List.of();
        List<Map.Entry<String, Double>> out = new ArrayList<>(set.size());
        for (ZSetOperations.TypedTuple<String> t : set) {
            if (t.getValue() != null && t.getScore() != null) {
                out.add(new AbstractMap.SimpleEntry<>(t.getValue(), t.getScore()));
            }
        }
        return out;
    }

    @Override
    public long zrevrank(String member) {
        ensureSeed();
        Long rank = z().reverseRank(key(), member);
        return rank == null ? -1 : rank;
    }

    @Override
    public int zcard() {
        ensureSeed();
        Long n = z().zCard(key());
        return n == null ? 0 : n.intValue();
    }

    @Override
    public String key() {
        return PREFIX + LocalDate.now();
    }

    @Override
    public void decay(double amount) {
        ensureSeed();
        Set<ZSetOperations.TypedTuple<String>> all = z().rangeWithScores(key(), 0, -1);
        if (all == null) return;
        for (ZSetOperations.TypedTuple<String> t : all) {
            if (t.getValue() == null || t.getScore() == null) continue;
            double next = Math.max(0.0, t.getScore() - amount);
            z().add(key(), t.getValue(), next);
        }
    }

    private void ensureSeed() {
        String today = LocalDate.now().toString();
        if (today.equals(seededDate)) return;
        synchronized (this) {
            if (today.equals(seededDate)) return;
            String k = key();
            Long size = z().zCard(k);
            if (size == null || size == 0) {
                z().add(k, "t1", 86);
                z().add(k, "t4", 152);
                z().add(k, "t11", 121);
                z().add(k, "t3", 178);
                z().add(k, "t6", 97);
                z().add(k, "t12", 64);
                z().add(k, "t7", 73);
                z().add(k, "t2", 41);
                z().add(k, "t10", 55);
                z().add(k, "t5", 33);
            }
            redis.expire(k, Duration.ofDays(2));
            seededDate = today;
        }
    }
}