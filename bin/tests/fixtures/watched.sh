# shellcheck shell=bash
# watched <directory> <file> <tool>...: stand-ins that note their arguments, their environment and which of the descriptors 5 to 9, the ones of the locks and
# the log, are open to them, and then do the work (#2626).
watched() {
  local dir=$1 file=$2 tool real; shift 2
  mkdir -p "$dir"; : > "$file"
  for tool in "$@"; do
    real=$(type -P "$tool") || continue
    cat > "$dir/$tool" <<SH
#!/bin/bash
{ echo "call $tool \$*"; /usr/bin/env; for lock in 5 6 7 8 9; do if { true <&"\$lock"; } 2>/dev/null; then echo "lock \$lock $tool \$*"; fi; done; } >> "$file"
exec "$real" "\$@"
SH
    chmod +x "$dir/$tool"
  done
}
