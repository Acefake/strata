import { Thumbnail } from "./bridge";
import { DailyChart } from "./DailyChart";
import { source as liveSource } from "virtual:operations-data";
import React, { useMemo } from "react";
import { RefreshCw } from "lucide-react";
import { Chart } from "./panels";
import { metrics } from "virtual:operations-data";

const number = new Intl.NumberFormat("zh-CN");
export function Cover({ work }) {
  return work?.cover ? (
    <Thumbnail
      className="workCover"
      alt="作品封面"
      loading="lazy"
      decoding="async"
      id={work.cover}
    />
  ) : null;
}

export function HomeStats({
  data,
  renderSamples,
  labels,
  start,
  end,
  metric,
  chooseMetric,
  seeWorks,
  accounts,
}) {
  const groups = useMemo(() => {
    const buckets = new Map<string, any>();
    for (const r of data) {
      if (r.date > end) continue;
      const account = r.platform + "/" + r.id;
      const id = JSON.stringify([account, r.source]);
      if (!buckets.has(id))
        buckets.set(id, {
          account,
          source: r.source,
          dates: new Map(),
          samples: [],
        });
      const group = buckets.get(id);
      group.samples.push(r);
      const dates = group.dates;
      if (!dates.has(r.date))
        dates.set(r.date, {
          date: r.date,
          posts: new Map(),
          account: {},
          daily: {},
        });
      const day = dates.get(r.date);
      if (r.work && r.scope === "作品累计") day.posts.set(r.work, r);
      else if (!r.work && r.scope === "后台累计") day.account = r;
      else if (!r.work && r.scope === "当日新增") day.daily = r;
    }
    return [...buckets.values()].map((group) => {
      const days = [...group.dates.values()].sort((a, b) =>
        a.date.localeCompare(b.date),
      );
      const latest = days.at(-1);
      const posts: any[] = [...latest.posts.values()];
      const cards = [];
      for (const name of metrics) {
        const eligible = posts.filter((r) => r[name] != null);
        if (eligible.length && name !== "粉丝")
          cards.push({
            name,
            kind: "作品累计",
            value: eligible.reduce((n, r) => n + r[name], 0),
            count: eligible.length,
          });
        if (latest.account[name] != null)
          cards.push({ name, kind: "账号累计", value: latest.account[name] });
        if (latest.daily[name] != null)
          cards.push({ name, kind: "当日新增", value: latest.daily[name] });
      }
      return { ...group, days, latest, posts, cards };
    });
  }, [data, end]);
  if (!groups.length)
    return (
      <div className="row">
        截至 {end} 没有采集记录。
        <button onClick={seeWorks}>
          <RefreshCw size={14} />
          前往作品管理同步
        </button>
      </div>
    );
  return (
    <>
      {groups.map(
        ({ account, source, latest, days, posts, cards, samples }) => {
          const active = cards.find((c) => c.name === metric) || cards[0];
          const points =
            active && source !== liveSource
              ? days
                  .filter((d) => d.date >= start)
                  .map((d) => {
                    const measured: any[] = [...d.posts.values()].filter(
                      (r: any) => r[active.name] != null,
                    );
                    const value =
                      active.kind === "作品累计"
                        ? measured.length
                          ? measured.reduce((sum, r) => sum + r[active.name], 0)
                          : null
                        : (active.kind === "账号累计" ? d.account : d.daily)[
                            active.name
                          ];
                    return { date: d.date, [active.name]: value };
                  })
                  .filter((p) => p[active.name] != null)
              : [];
          return (
            <section
              className="homeStats"
              key={JSON.stringify([account, source])}
            >
              <div className="row">
                <b className="grow">{labels.get(account) || account}</b>
                <small>
                  {source} · 采集于 {latest.date}
                </small>
              </div>
              <div className="statGrid">
                {posts.length > 0 && (
                  <button onClick={seeWorks}>
                    <span>已采集作品</span>
                    <b>{number.format(posts.length)}</b>
                    <small>查看作品 ›</small>
                  </button>
                )}
                {cards.map((c) => (
                  <button
                    key={c.kind + c.name}
                    aria-pressed={active === c}
                    onClick={() => chooseMetric(c.name)}
                  >
                    <span>{c.name}</span>
                    <b>{number.format(c.value)}</b>
                    <small>{c.count ? c.count + " 条作品合计" : c.kind}</small>
                  </button>
                ))}
              </div>
              {source === liveSource && (
                <DailyChart
                  days={days}
                  start={start}
                  end={end}
                  enabled={accounts.some(
                    (a) =>
                      a.platform + "/" + a.id === account &&
                      a.autoSync &&
                      !a.off,
                  )}
                />
              )}
              {renderSamples(samples)}
              {source !== liveSource && points.length > 1 && (
                <>
                  <h2>
                    {active.name}趋势 · {active.kind}
                  </h2>
                  <Chart points={points} metric={active.name} />
                </>
              )}
              {source !== liveSource && points.length === 1 && (
                <small>
                  所选时段只有一天的{active.name}
                  记录，下一次跨日同步后可查看趋势。
                </small>
              )}
              {source !== liveSource && !points.length && (
                <small>所选时段未采集数据，以上为截止日前最近一次记录。</small>
              )}
            </section>
          );
        },
      )}
    </>
  );
}
