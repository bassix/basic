# shellcheck shell=bash
# A Mac has no flock: the stand-in takes the same lock of the kernel on the descriptor that it inherits.
command -v flock >/dev/null || printf '#!/bin/bash\nexec python3 "%s" "$@"\n' "$T_DIR/flock.py" > "$T_DIR/stubs/flock"
cat > "$T_DIR/flock.py" <<'PY'
import fcntl, sys
try:
    fcntl.flock(int(sys.argv[-1]), fcntl.LOCK_EX | (0 if sys.argv[1] == '-w' else fcntl.LOCK_NB))
except BlockingIOError:
    sys.exit(1)
PY
