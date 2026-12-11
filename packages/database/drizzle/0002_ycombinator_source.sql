INSERT INTO "data_sources" ("key", "name", "kind", "website_url", "terms_url", "enabled")
VALUES (
  'ycombinator',
  'Y Combinator (yc-oss dataset)',
  'company_discovery',
  'https://github.com/yc-oss/api',
  NULL,
  false
)
ON CONFLICT ("key") DO NOTHING;
