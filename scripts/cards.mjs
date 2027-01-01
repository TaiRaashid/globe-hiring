export function escapeHtml(value) {
  return String(value)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

export function card(html, path, title, summary) {
  const label = escapeHtml(title + " | Startup Orbit"),
    body = escapeHtml(summary);
  const canonical = escapeHtml("https://startup-orbit.pages.dev" + path);
  return html
    .replace(/<title>.*?<\/title>/, () => "<title>" + label + "</title>")
    .replace(
      /<meta\s+(?:property="og:description"|name="description"|property="og:title")\s+content="[^"]*"\s*\/?>/g,
      "",
    )
    .replace(
      "</head>",
      () =>
        `<link rel="canonical" href="${canonical}"><meta property="og:url" content="${canonical}"><meta property="og:title" content="${label}"><meta property="og:description" content="${body}"><meta name="description" content="${body}"></head>`,
    )
    .replace(
      '<div id="root"></div>',
      () =>
        `<div id="root"><noscript><h1>${label}</h1><p>${body}</p><a href="/about/">About Startup Orbit</a></noscript></div>`,
    );
}
