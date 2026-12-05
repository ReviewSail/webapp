"""Rehearse the pending release in an offline disposable Postgres database.

Uses only the existing synthetic archive and repository SQL. Never opens the
encrypted Production backup, reads a user passphrase, or contacts a hosted DB.
"""

import hashlib
import json
from pathlib import Path
import subprocess
import time
import uuid


ROOT = Path(__file__).resolve().parent.parent
IMAGE = "sha256:21ab971149317ea9cd12a8126fe4ebb34def08c8972956b0958cba0924409dab"
ARCHIVE = ROOT / "audit/release/.generated/reviewsail_restore_84f100c68f29/synthetic-database.dump"
ARCHIVE_HASH = "5d814e7dae87773867c56062e4b1baeaf506fcb40609b6fc991745d07cacb0ec"
# Read-only Production function fingerprints captured on 29 November 2026.
EXPECTED_BASELINE = {
    "guest_feedback_api.save_guest_feedback": "26754b978c0573def922855fe9e3d58c",
    "owner_alert_api.claim": "12ed25c114a6df9c509518b3bbfa1472",
    "public.claim_message_send": "a4dd114cd7b8b20bd6d299776f76d6d7",
    "public.finish_message_send": "479cd4d4efac3038491fc16e40f18184",
    "public.import_guest_batch": "0796cff874892c4c812b54c9c0f7cb92",
    "public.message_send_is_due": "8f8c3a311b459dad46021211a63ffc3d",
    "public.select_due_guest_messages": "13d9808c9baf9d3194e387c19d82c0ff",
}


def main():
    archive = ARCHIVE.read_bytes()
    assert hashlib.sha256(archive).hexdigest() == ARCHIVE_HASH
    container = "reviewsail-arrival-rehearsal-" + uuid.uuid4().hex[:12]
    started = False

    def docker(args, data=None):
        result = subprocess.run(["docker", *args], input=data, capture_output=True, timeout=60)
        # Inputs and diagnostics belong solely to the known synthetic fixture.
        assert result.returncode == 0, result.stderr.decode(errors="replace")[:3000]
        return result.stdout.decode()

    def sql(text, database="reviewsail_candidate", user="postgres"):
        return docker([
            "exec", "-i", "-e", "PGPASSWORD=local-disposable-rehearsal-only", container,
            "psql", "-w", "-X", "-q", "-A", "-t", "-U", user, "-d", database,
            "--set", "ON_ERROR_STOP=1", "--file=-",
        ], text.encode()).strip()

    try:
        docker([
            "run", "--pull", "never", "--rm", "-d", "--network", "none",
            "--name", container, "--log-driver", "none", "--tmpfs",
            "/var/lib/postgresql/data:rw,nosuid,size=512m",
            "-e", "POSTGRES_PASSWORD=local-disposable-rehearsal-only", IMAGE,
        ])
        started = True
        isolation = json.loads(docker(["inspect", container]))[0]
        assert isolation["HostConfig"]["NetworkMode"] == "none"
        assert isolation["HostConfig"]["AutoRemove"] is True
        assert not isolation["HostConfig"]["Binds"]
        assert not isolation["HostConfig"]["PortBindings"]
        for _ in range(45):
            state = docker(["inspect", container, "--format", "{{.State.Health.Status}}"]).strip()
            if state == "healthy":
                break
            assert state != "unhealthy"
            time.sleep(1)
        else:
            raise AssertionError("Synthetic target did not become healthy")
        sql("CREATE DATABASE reviewsail_candidate WITH TEMPLATE template0 OWNER postgres;", "postgres", "supabase_admin")
        docker([
            "exec", "-i", "-e", "PGPASSWORD=local-disposable-rehearsal-only", container,
            "pg_restore", "-U", "supabase_admin", "-d", "reviewsail_candidate",
            "--single-transaction", "--exit-on-error",
        ], archive)
        print("PASS: existing synthetic archive restored to an offline target")
        # These baseline migrations are already live in Production. Monthly cron
        # timing is outside this rehearsal: it changes no referenced function.
        for name in [
            "20260924205942_protect_digest_sends.sql",
            "20260925092234_enforce_order_customer_account.sql",
            "20260925124433_admin_only_message_template_writes.sql",
            "20261121090801_restrict_internal_definer_function_execution.sql",
        ]:
            sql((ROOT / "supabase/migrations" / name).read_text())
        fingerprints = json.loads(sql("""
            select json_object_agg(n.nspname||'.'||p.proname,md5(pg_get_functiondef(p.oid)))
            from pg_proc p join pg_namespace n on n.oid=p.pronamespace
            where (n.nspname='public' and p.proname in
              ('message_send_is_due','select_due_guest_messages','claim_message_send','finish_message_send','import_guest_batch'))
              or (n.nspname='guest_feedback_api' and p.proname='save_guest_feedback')
              or (n.nspname='owner_alert_api' and p.proname='claim');
        """))
        assert fingerprints == EXPECTED_BASELINE, "Synthetic function definitions differ from Production baseline"
        print("PASS: all seven replaced function definitions match current Production fingerprints")
        for name in [
            "20261123145240_arrival_guest_help.sql",
            "20261128214650_permanent_property_help_links.sql",
            "20261204200000_default_guest_checkins_off.sql",
        ]:
            data = (ROOT / "supabase/migrations" / name).read_bytes()
            sql(data.decode())
            print("PASS: exact pending migration", name, hashlib.sha256(data).hexdigest())
        checks = (ROOT / "scripts/test-arrival-pilot.sql").read_text()
        sql(checks)
        print("PASS: arrival timing, quiet hours, duplicate claims, guest reports, host alerts, staff and tenant isolation")
        context = json.loads(sql("""
            select json_build_object(
              'named_properties', (select count(*) from public.locations where public_help_slug is not null),
              'reservations', (select count(*) from private.property_help_slug_reservations),
              'guest_checkins_default_off', (select column_default = 'false'
                from information_schema.columns where table_schema='public'
                  and table_name='locations' and column_name='midstay_enabled'),
              'anon_table_access', has_table_privilege('anon','private.stay_issues','SELECT'),
              'anon_slug_rpc', has_function_privilege('anon','public.get_property_help_context(text)','EXECUTE'));
        """))
        assert context["named_properties"] == context["reservations"]
        assert context["guest_checkins_default_off"] is True
        assert context["anon_table_access"] is False
        assert context["anon_slug_rpc"] is True
        print("PASS: permanent help links and private issue permissions in the full application schema")
    finally:
        if started:
            docker(["stop", container])
            remaining = docker(["ps", "-a", "--filter", "name=" + container, "--format", "{{.Names}}"])
            assert not remaining.strip()
            print("PASS: disposable rehearsal database removed")


if __name__ == "__main__":
    main()
