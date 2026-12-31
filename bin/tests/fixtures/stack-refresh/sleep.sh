#!/bin/bash
# Health progresses by fixture probes, never by wall-clock time.
printf 'sleep %s\n' "$*" >>"$FAKE_LOG"
