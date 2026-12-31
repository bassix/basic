#!/bin/sh
set -eu
curl --fail-with-body --silent --show-error \
  --header 'Accept: application/ld+json' \
  'http://localhost:10242/api/blog/posts?locale=en&page=1'
