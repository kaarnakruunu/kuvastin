"""Optional e-mail when a watched relay goes silent or comes back. Off unless configured (see .env.example)."""
import logging
import os
import smtplib
import ssl
from email.message import EmailMessage

log = logging.getLogger("status-site")


def storm(changed, relays):
    """Many relays failing in the same reading points to the listening side, not to the relays: send nothing."""
    return changed >= 5 and changed > 0.1 * max(1, relays)


def watched():
    return {k.strip().lower() for k in os.environ.get("WATCH_KEYS", "").split(",") if k.strip()}


def send(node, event, base_url):
    host, to = os.environ.get("SMTP_HOST"), os.environ.get("ALERT_TO")
    if not host or not to:
        return False
    mail = EmailMessage()
    mail["From"], mail["To"] = os.environ.get("ALERT_FROM", to), to
    mail["Subject"] = f"{' '.join(node['name'].split())}: {node['headline'].lower()}"
    mail.set_content(f"{event}\n\nSee why, and its history:\n{base_url}/#/node/{node['key']}\n")
    with smtplib.SMTP(host, int(os.environ.get("SMTP_PORT", "587")), timeout=20) as s:
        s.starttls(context=ssl.create_default_context())      # checks the certificate; raises if the server has no TLS
        if os.environ.get("SMTP_USER"):
            s.login(os.environ["SMTP_USER"], os.environ["SMTP_PASSWORD"])
        s.send_message(mail)
    log.info("alert sent for %s", node["name"])
    return True
