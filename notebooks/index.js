/**
 * 公開する marimo notebook。
 * ハブのリンク・末尾スラッシュへのリダイレクト・アセット配信がすべて
 * ここから導出されるので、notebook の追加はこの配列だけで済む
 * （wasm への書き出しは .github/workflows/deploy-notebook.yml 側）。
 */
const NOTEBOOKS = [
  {
    slug: "energy",
    title: "Energy Analysis",
    description: "軽量なサマリー分析ノートブック",
  },
  {
    slug: "detailed",
    title: "Detailed Energy Analysis",
    description: "期間・曜日・天気相関まで見る詳細分析ノートブック",
  },
];

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const path = url.pathname;

    if (path.startsWith("/health")) {
      return new Response(JSON.stringify({ made: "with marimo" }), {
        headers: { "Content-Type": "application/json" },
      });
    }

    if (path === "/") {
      const html = `<!doctype html>
<html lang="ja">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>Energy Monitor Notebooks</title>
    <style>
      :root {
        color-scheme: light;
      }
      body {
        margin: 0;
        font-family: "Hiragino Sans", "Noto Sans JP", sans-serif;
        background: #f4f7fb;
        color: #1b2733;
      }
      main {
        max-width: 720px;
        margin: 0 auto;
        padding: 32px 20px 40px;
      }
      h1 {
        margin: 0 0 10px;
        font-size: 28px;
      }
      p {
        margin: 0 0 20px;
        line-height: 1.6;
      }
      .links {
        display: grid;
        gap: 12px;
      }
      a {
        display: block;
        padding: 14px 16px;
        border-radius: 10px;
        border: 1px solid #c9d8ea;
        background: #ffffff;
        color: inherit;
        text-decoration: none;
      }
      a:hover {
        background: #ecf4ff;
      }
      .title {
        font-weight: 700;
        margin-bottom: 2px;
      }
      .desc {
        font-size: 14px;
        opacity: 0.9;
      }
    </style>
  </head>
  <body>
    <main>
      <h1>Energy Monitor Notebook Hub</h1>
      <p>公開中の marimo notebook を選択してください。</p>
      <div class="links">
${NOTEBOOKS.map(
  (nb) => `        <a href="/${nb.slug}/">
          <div class="title">${nb.title}</div>
          <div class="desc">${nb.description}</div>
        </a>`,
).join("\n")}
      </div>
    </main>
  </body>
</html>`;
      return new Response(html, {
        headers: { "Content-Type": "text/html; charset=utf-8" },
      });
    }

    for (const { slug } of NOTEBOOKS) {
      if (path === `/${slug}`) {
        return Response.redirect(`${url.origin}/${slug}/`, 308);
      }
      if (path === `/${slug}/` || path === `/${slug}/index.html`) {
        return env.ASSETS.fetch(new Request(`${url.origin}/${slug}/index.html`, request));
      }
    }

    return env.ASSETS.fetch(request);
  },
};
