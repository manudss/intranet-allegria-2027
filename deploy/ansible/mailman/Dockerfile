# Persistent synthetic Mailman Core. Build in GitHub, never on OVH.
FROM python:3.12-slim-bookworm@sha256:139b4d7d7a59d354cc889099e972f4b3e1652b71ee03209024e74c76660d8ac7
WORKDIR /opt/alegria-mailman
COPY deploy/mailman/lab/requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt \
 && groupadd --gid 12021 mailman-fixture \
 && useradd --uid 12021 --gid 12021 --no-create-home --home-dir /tmp mailman-fixture \
 && install -d -m 0700 -o 12021 -g 12021 /var/lib/alegria-mailman \
 && install -m 0600 -o 12021 -g 12021 /dev/null /var/lib/alegria-mailman/.fixture-volume
COPY deploy/mailman/lab/service.py ./service.py
COPY deploy/ansible/mailman/core.py ./core.py
COPY deploy/ansible/mailman/probe.py ./probe.py
LABEL org.alegria.purpose=mailman-ovh-fictional org.alegria.mailman.version=3.3.10
ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1 HOME=/tmp
USER 12021:12021
HEALTHCHECK --interval=10s --timeout=6s --start-period=35s --retries=5 \
 CMD ["python", "/opt/alegria-mailman/core.py", "health"]
CMD ["python", "/opt/alegria-mailman/core.py", "serve"]
