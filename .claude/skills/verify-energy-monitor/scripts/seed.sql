-- 29 日ぶんの毎分データ。__BASE__ は起動時刻（分単位に切り捨てた UNIX 秒）。n は「何分前か」。
-- スパイク: n=5 → 3600 W, n=2000 → 4200 W, n=20000 → 4800 W。
-- cum_raw は 998000 から始まり、約 2 週間前に 999999 → 0 と一周する（0.1 kWh 単位）。
WITH RECURSIVE m(n) AS (SELECT 0 UNION ALL SELECT n + 1 FROM m WHERE n < 41759),
w AS (
  SELECT n, __BASE__ - n * 60 AS t,
    CASE n WHEN 5 THEN 3600 WHEN 2000 THEN 4200 WHEN 20000 THEN 4800
    ELSE 300 + (n * 37) % 200
      + CASE WHEN ((__BASE__ - n * 60) / 3600 + 9) % 24 BETWEEN 18 AND 22 THEN 800 ELSE 0 END
    END AS watts
  FROM m
),
c AS (SELECT t, watts, (998000 + SUM(watts) OVER (ORDER BY t) / 6000) % 1000000 AS raw FROM w)
INSERT INTO power_log (ts, watts, ampere, cum_raw, cum_kwh)
SELECT datetime(t, 'unixepoch'), watts, ROUND(watts / 100.0, 1), raw, ROUND(raw * 0.1, 1) FROM c ORDER BY t;
