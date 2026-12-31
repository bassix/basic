if [ -t 1 ] && command -v tput >/dev/null 2>&1 && [ "$(tput colors 2>/dev/null || echo 0)" -ge 8 ]; then
  RED=$(tput setaf 1)
  GREEN=$(tput setaf 2)
  BLUE=$(tput setaf 4)
  YELLOW=$(tput bold)$(tput setaf 3)
  NC=$(tput sgr0)
else
  RED=""
  GREEN=""
  BLUE=""
  YELLOW=""
  NC=""
fi
