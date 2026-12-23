package com.phonelink.bridge;

/** 两机开机时间不同。用往返报文估计两个 elapsedRealtime 的差，每条连接单独采样。 */
final class LinkTiming {
    private static final long MAX_RTT_MS = 1000;
    private static final long EXPIRE_MS = 180_000;
    private long lastProbe = -1, sampledAt = -1, rtt = -1, offset;
    private int probes;

    /** 只借已有的 state 消息触发，连接初期多采两次，之后每分钟一次。 */
    boolean shouldProbe(long now) {
        if (lastProbe >= 0 && now - lastProbe < (probes < 3 ? 2000 : 60_000)) return false;
        lastProbe = now;
        probes++;
        return true;
    }

    // t0、t3 为副屏发出和收到的时刻，t1、t2 为主机收到和发出的时刻。
    // 扣掉主机处理耗时，优先使用近期排队最少的一次，避免大封面、更新包带偏时钟。
    void observe(long t0, long t1, long t2, long t3) {
        if (t0 < lastProbe || lastProbe < 0 || t1 < 0 || t2 < t1 || t3 < t0) return;
        long roundTrip = (t3 - t0) - (t2 - t1);
        if (roundTrip < 0 || roundTrip > MAX_RTT_MS) return;
        if (sampledAt >= 0 && t3 - sampledAt < 90_000 && roundTrip > rtt) return;
        offset = t0 - t1 + roundTrip / 2;
        sampledAt = t3;
        rtt = roundTrip;
    }

    long roundTrip(long now) {
        return sampledAt >= 0 && now - sampledAt < EXPIRE_MS ? rtt : -1;
    }

    /** 未对时或不可信时仅补偿副屏本地的消息排队时间，兼容旧主机。 */
    long localTime(long hostTime, long receivedAt) {
        if (hostTime < 0 || roundTrip(receivedAt) < 0) return receivedAt;
        long mapped = hostTime + offset;
        return mapped > receivedAt || mapped < receivedAt - 10_000 ? receivedAt : mapped;
    }
}
