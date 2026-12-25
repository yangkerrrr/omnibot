"""Run once per minute on the Keycloak Docker host as root."""
import json
import os
import pwd
import subprocess
import sys
import tempfile
import time
from pathlib import Path

container, owner, directory = sys.argv[1:]
account = pwd.getpwnam(owner)
query = """
WITH pairs AS (
  SELECT f.federated_user_id AS discord, u.id, u.username,
         count(*) OVER (PARTITION BY f.federated_user_id) AS matches,
         count(*) OVER (PARTITION BY lower(u.username)) AS names
  FROM federated_identity f
  JOIN user_entity u ON u.id = f.user_id AND u.realm_id = f.realm_id
  JOIN realm r ON r.id = u.realm_id
  WHERE r.name = 'yingid' AND f.identity_provider = 'discord' AND u.enabled
)
SELECT COALESCE(json_object_agg(discord, username), '{}')
FROM pairs WHERE matches = 1 AND names = 1
AND discord ~ '^[0-9]{17,20}$' AND username ~ '^[A-Za-z0-9_]{1,16}$'
"""
data = subprocess.check_output([
    "docker", "exec", container, "sh", "-c",
    'exec psql -XAt -v ON_ERROR_STOP=1 -U "$POSTGRES_USER" -d "$POSTGRES_DB" -c "$1"',
    "_", query
], timeout=15)
os.setgroups([])
os.setgid(account.pw_gid)
os.setuid(account.pw_uid)
with tempfile.NamedTemporaryFile(mode="w", dir=directory, delete=False) as out:
    json.dump({"updated": int(time.time()*1000), "players": json.loads(data)}, out)
os.replace(out.name, Path(directory) / "yingid-links.json")
