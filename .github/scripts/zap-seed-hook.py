"""ZAP baseline hook to seed all private user and admin routes into ZAP."""

import os


def zap_started(zap, target):
    urls_file = "/zap/wrk/dast-urls.txt"
    if not os.path.exists(urls_file):
        return
    with open(urls_file, "r", encoding="utf-8") as f:
        for line in f:
            url = line.strip()
            if url:
                zap.core.access_url(url=url, followredirects=True)
