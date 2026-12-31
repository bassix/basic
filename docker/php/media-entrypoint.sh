#!/bin/sh
set -eu

. /var/www/html/docker/php/content-model.sh
content_model_apply /var/www/html
exec php "$@"
