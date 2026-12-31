# shellcheck shell=bash
# The supervisor's state directory on the host (#1885): SUPERVISOR_DATA/state, default docker-data/supervisor/state.
# Sourced after lib/common.sh; sets STATE and DATA.
DATA=$(env_value SUPERVISOR_DATA)
DATA=${DATA:-./docker-data/supervisor}
case "$DATA" in /*) ;; *) DATA=$BASIC_ROOT/${DATA#./} ;; esac
STATE=$DATA/state
mkdir -p "$STATE"
