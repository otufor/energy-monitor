# /// script
# requires-python = ">=3.13"
# dependencies = [
#     "altair>=6.0.0",
#     "marimo>=0.20.2",
#     "pyzmq>=27.1.0",
# ]
# ///

import marimo

__generated_with = "0.20.4"
app = marimo.App(width="medium")


@app.cell
async def _():
    import json
    import os
    import sys
    import urllib.request
    from datetime import datetime, timedelta, timezone
    from pathlib import Path

    import marimo as mo

    try:
        import altair as alt
    except ModuleNotFoundError:
        import micropip

        await micropip.install("altair")
        import altair as alt

    def load_notebook_env():
        env_path = Path(__file__).with_name(".env")
        loaded = {}

        if not env_path.exists():
            return loaded

        for raw_line in env_path.read_text(encoding="utf-8").splitlines():
            line = raw_line.strip()
            if not line or line.startswith("#") or "=" not in line:
                continue
            key, value = line.split("=", 1)
            loaded[key.strip()] = value.strip()

        return loaded

    notebook_env = load_notebook_env()
    # 公開版（WASM）からは localhost に接続できないため、本番の Workers を既定にする
    fallback_api_url = (
        "https://energy-monitor-workers.mh076144.workers.dev"
        if sys.platform == "emscripten"
        else "http://localhost:8787"
    )
    default_api_url = os.environ.get(
        "MARIMO_WORKERS_API_URL",
        notebook_env.get("MARIMO_WORKERS_API_URL", fallback_api_url),
    )
    default_api_key = os.environ.get(
        "MARIMO_API_KEY",
        notebook_env.get("MARIMO_API_KEY", ""),
    )

    # 日次レポートの対象日 (YYYY-MM-DD)。指定すると、直近ではなくその日の 0 時から 24 時を表示する
    report_date = os.environ.get("MARIMO_REPORT_DATE")

    jst = timezone(timedelta(hours=9))
    return (
        alt,
        datetime,
        default_api_key,
        default_api_url,
        json,
        jst,
        mo,
        os,
        Path,
        report_date,
        urllib,
    )


@app.cell
def _(mo):
    mo.md(
        """
        # Energy Monitor Analysis
        """
    )
    return


@app.cell
def _(default_api_url, mo):
    api_url = mo.ui.text(
        value=default_api_url,
        label="Workers API URL",
        full_width=True,
    )
    api_url
    return (api_url,)


@app.cell
def _(default_api_key, mo):
    api_key = mo.ui.text(
        value=default_api_key,
        label="API Key (X-Api-Key)",
        full_width=True,
        kind="password",
    )
    api_key
    return (api_key,)


@app.cell
def _(mo):
    minutes_slider = mo.ui.slider(
        start=30,
        stop=1440,
        step=30,
        value=60,
        label="Recent data (minutes)",
    )
    minutes_slider
    return (minutes_slider,)


@app.cell
def _(api_key, api_url, datetime, json, jst, minutes_slider, mo, report_date, urllib):
    allowed_hosts = {
        "localhost",
        "127.0.0.1",
        "energy-monitor-workers.mh076144.workers.dev",
        "energy-monitor-notebook.mh076144.workers.dev",
    }

    def is_allowed_url(raw: str) -> bool:
        try:
            from urllib.parse import urlparse

            parsed = urlparse(raw)
            return parsed.scheme in ("http", "https") and parsed.hostname in allowed_hosts
        except Exception:
            return False

    def fetch_json(path: str):
        base = api_url.value.rstrip("/")
        if not is_allowed_url(base):
            return {"error": f"Blocked: '{base}' is not an allowed API host"}

        headers = {
            "Accept": "application/json",
            "User-Agent": "energy-monitor-notebook/1.0",
        }
        if api_key.value:
            headers["X-Api-Key"] = api_key.value

        try:
            req = urllib.request.Request(base + path, headers=headers)
            with urllib.request.urlopen(req, timeout=10) as resp:
                return json.loads(resp.read())
        except Exception as exc:
            return {"error": str(exc)}

    if report_date:
        recent_data = fetch_json(
            f"/api/power/range?from={report_date}T00:00:00%2B09:00&to={report_date}T23:59:59%2B09:00"
        )
    else:
        recent_data = fetch_json(f"/api/power/recent?minutes={minutes_slider.value}")

    chart_data = []
    if isinstance(recent_data, list) and recent_data:
        # 時差なしの日本時間にして、見る環境の時差に関係なく同じ時刻で描く
        chart_data = [
            {
                **row,
                "ts_jst": datetime.fromisoformat(f"{row['ts']}+00:00")
                .astimezone(jst)
                .replace(tzinfo=None)
                .isoformat(),
            }
            for row in recent_data
        ]
        latest = recent_data[-1]
        latest_view = mo.md(
            f"""
            ## Latest Reading

            | Metric | Value |
            |--------|-------|
            | Timestamp (UTC) | `{latest.get('ts', '-')}` |
            | Power | **{latest.get('watts', 0):.0f} W** |
            | Current | **{latest.get('ampere', 0):.1f} A** |
            | Cumulative | **{latest.get('cum_kwh', 0):.1f} kWh** |
            """
        )
    else:
        latest_view = mo.callout(
            mo.md(f"No data - check API URL or API key.\n\n`{recent_data}`"),
            kind="warn",
        )

    latest_view
    return chart_data, fetch_json


@app.cell
def _(alt, chart_data, mo):
    if not chart_data:
        mo.stop(True)

    power_chart = (
        alt.Chart(alt.Data(values=chart_data))
        .mark_area(line=True, color="#4f86c6", opacity=0.3)
        .encode(
            x=alt.X("ts_jst:T", title="Time (JST)"),
            y=alt.Y("watts:Q", title="Watts"),
            tooltip=[alt.Tooltip("ts_jst:T", format="%m-%d %H:%M"), "watts:Q"],
        )
        .properties(width="container", height=300, title="Power (W) over time")
    )

    mo.ui.altair_chart(power_chart)
    return


@app.cell
def _(alt, chart_data, mo):
    if not chart_data:
        mo.stop(True)

    ampere_chart = (
        alt.Chart(alt.Data(values=chart_data))
        .mark_line(color="#e07b39")
        .encode(
            x=alt.X("ts_jst:T", title="Time (JST)"),
            y=alt.Y("ampere:Q", title="Ampere"),
            tooltip=[alt.Tooltip("ts_jst:T", format="%m-%d %H:%M"), "ampere:Q"],
        )
        .properties(width="container", height=250, title="Current (A) over time")
    )

    mo.ui.altair_chart(ampere_chart)
    return


@app.cell
def _(datetime, jst, mo, report_date):
    today_jst = datetime.now(jst).strftime("%Y-%m-%d")
    date_picker = mo.ui.date(value=report_date or today_jst, label="Daily summary date (JST)")
    date_picker
    return (date_picker,)


@app.cell
def _(date_picker, fetch_json, mo):
    summary = fetch_json(f"/api/summary/{date_picker.value}")

    if "error" in summary or not summary:
        summary_view = mo.callout(mo.md(f"No summary data: `{summary}`"), kind="warn")
    else:
        summary_view = mo.md(
            f"""
            ## Daily Summary - {date_picker.value}

            | Metric | Value |
            |--------|-------|
            | Total consumption | **{summary.get('total_kwh', 0):.2f} kWh** |
            | Peak power | **{summary.get('peak_watts', 0):.0f} W** |
            | Peak time | `{summary.get('peak_time', '-')}` |
            | Average power | **{summary.get('avg_watts', 0):.0f} W** |
            | Estimated cost | **Yen {summary.get('cost_yen', 0):.0f}** |
            """
        )

    summary_view
    return


@app.cell
def _():
    return


if __name__ == "__main__":
    app.run()
