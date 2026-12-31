"""Container health checks: `api` asks the API (and through it the database), `worker` looks at its sign of life."""

import os
import sys
import time
import urllib.request

if sys.argv[1] == "api":
    host = os.environ.get("DJANGO_ALLOWED_HOSTS", "localhost").split(",")[0].strip() or "localhost"
    request = urllib.request.Request("http://127.0.0.1:8000/health", headers={"Host": host, "X-Forwarded-Proto": "https"})
    urllib.request.urlopen(request, timeout=4)
else:
    age = time.time() - os.stat(os.environ["WORKER_HEARTBEAT_FILE"]).st_mtime
    # The longest a single task may take: a batch of slow webhooks.
    sys.exit(age > 300)
