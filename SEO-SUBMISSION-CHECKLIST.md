# HablaYa Search Submission Checklist

After deploying the regenerated blog and sitemap:

1. Open Google Search Console for `https://hablaya.cloud/` and submit `https://hablaya.cloud/sitemap.xml`.
2. In Google URL Inspection, inspect `/blog/`, every `/blog/{lang}/` collection,
   every `/learn/{lang}/` hub, the three public trust pages, and at least one
   reviewed non-brand article per release cohort. Start with the six cornerstone
   families; do not request indexing for draft or holdout content.
3. In the Google Page Indexing report, map any "not indexed" rows to exact reasons before changing the repo again. The app shell is intentionally `noindex,follow`; public ranking targets are `/`, `/blog/`, `/blog/{lang}/{slug}/`, `/learn/{lang}/`, `/privacy`, and `/terms`.
4. Open Bing Webmaster Tools and submit the same sitemap. This also helps Yahoo-adjacent discovery because Yahoo organic results are powered in part by Bing.
5. Run `npm run submit:indexnow -- --dry-run --since=YYYY-MM-DD` locally to inspect only URLs whose truthful sitemap `lastmod` changed in the release. For redirects or removals no longer present in the sitemap, pass each old URL with `--url=https://hablaya.cloud/...` or use a reviewed `--urls-file`.
6. After the deploy is live, repeat the reviewed command without `--dry-run` to notify IndexNow-supported search engines. The script refuses an unscoped bulk submission; `--all` is reserved for an intentional full resubmission. IndexNow is useful for Bing-supported engines; Google discovery should use sitemap submission and URL Inspection.
7. In Bing Webmaster Tools, check IndexNow and sitemap reports for accepted URLs.
8. In Firebase or GA4, monitor `acquisition_entry`, landing page paths for `/blog/`, article URLs, `/learn/{lang}/` hubs, and the landing-to-onboarding-to-first-practice funnel. Separate branded queries like `hablaya` from non-brand discovery and report ChatGPT (`utm_source=chatgpt.com`) plus known AI referrers as their own acquisition segment.
9. If Search Console exposes the Generative AI performance report for this property, export it weekly alongside the standard query/page/device/country reports. Log the report as unavailable rather than substituting manual prompt impressions when it is not present.
10. Record each cohort's immutable, locale-stratified 20% holdout from its
    eligible reviewed-candidate URLs before release, then
    review recovery at 7, 14, 28, and 56 days. Protect the branded homepage
    first; pause later content cohorts if branded clicks or CTR remain more than
    10% below the preceding 28-day baseline.
