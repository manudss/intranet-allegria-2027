# Dedicated fixture-only image; unrelated to Alegria's deploy/production images.
FROM node:24.15.0-bookworm-slim
WORKDIR /opt/alegria-rehearsal
RUN apt-get update && apt-get install -y --no-install-recommends python3 python3-venv tini postgresql-15 \
    && rm -rf /var/lib/apt/lists/*
COPY deploy/mailman/lab/requirements.txt ./requirements.txt
RUN python3 -m venv /opt/rehearsal-python && /opt/rehearsal-python/bin/pip install --no-cache-dir -r requirements.txt
COPY deploy/mailman/lab ./deploy/mailman/lab
COPY apps/api/src/app/core/mailing-lists ./apps/api/src/app/core/mailing-lists
COPY apps/api/src/app/core/volunteer-teams ./apps/api/src/app/core/volunteer-teams
COPY apps/api/src/database/migrations/1792100000000-AddVolunteerOrganization.ts ./apps/api/src/database/migrations/
RUN mkdir -p /opt/rehearsal-fixtures && bash deploy/mailman/lab/intranet/prepare.sh /opt/rehearsal-fixtures
ENV ALEGRIA_REHEARSAL_SOURCE_LAB=/opt/alegria-rehearsal/deploy/mailman/lab \
    ALEGRIA_REHEARSAL_FIXTURE_DIR=/opt/rehearsal-fixtures \
    ALEGRIA_REHEARSAL_PG_BIN=/usr/lib/postgresql/15/bin \
    ALEGRIA_COMPACT_REHEARSAL=1 MALLOC_ARENA_MAX=2 \
    NODE_OPTIONS="--max-old-space-size=96 --max-semi-space-size=4" \
    PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1
USER node
# No port declaration or publication. The only HTTP listener is loopback by default.
ENTRYPOINT ["/usr/bin/tini", "--"]
CMD ["/opt/rehearsal-python/bin/python", "deploy/mailman/lab/interactive/server.py"]
