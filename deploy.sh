#!/usr/bin/env bash
# Installs the site as a user service on this machine. Address, port and the rest: .env (see .env.example).
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd)
[ -x "$here/.venv/bin/python" ] || python3 -m venv "$here/.venv"
"$here/.venv/bin/pip" install -q -r "$here/requirements.txt"
# Ridgehop (terrain check) gets its own environment: it is run as a program, and its 250 MB of map libraries stay out of the site.
[ -x "$here/.venv-ridgehop/bin/python" ] || python3 -m venv "$here/.venv-ridgehop"
"$here/.venv-ridgehop/bin/pip" install -q -r "$here/requirements-ridgehop.txt"
mkdir -p ~/.config/systemd/user
for unit in kuvastin.service kuvastin-backup.service kuvastin-backup.timer; do
    sed "s#@HERE@#$here#g" "$here/$unit" > ~/.config/systemd/user/"$unit"
done
systemctl --user daemon-reload
systemctl --user enable kuvastin.service
systemctl --user restart kuvastin.service
if grep -qs "^BACKUP_REMOTE=." "$here/.env"; then
    systemctl --user enable --now kuvastin-backup.timer
else
    systemctl --user disable --now kuvastin-backup.timer
fi
