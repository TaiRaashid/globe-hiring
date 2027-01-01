export function entry(path: string) {
  const match = /^\/(job|company)\/([^/]+)\/?$/.exec(path);
  let id = "";
  try {
    if (match) id = decodeURIComponent(match[2]);
  } catch {
    /* Malformed shared link. */
  }
  if (id.length > 512 || /[\p{Cc}]/u.test(id)) id = "";
  const category = /^\/jobs(?:\/(india|remote|internships))?\/?$/.exec(path);
  return {
    jobs: Boolean(category || match?.[1] === "job"),
    jobId: match?.[1] === "job" ? id : "",
    companyId: match?.[1] === "company" ? id : "",
    filters: {
      q: "",
      remote_only: category?.[1] === "remote",
      india_only: category?.[1] === "india",
      kind: category?.[1] === "internships" ? "internship" : "",
    },
  };
}
