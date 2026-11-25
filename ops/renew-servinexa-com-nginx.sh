#!/bin/sh
set -eu
case " ${RENEWED_DOMAINS:-} " in
    *" servinexa.com "*)
        /usr/sbin/nginx -t
        /bin/systemctl reload nginx
        ;;
esac
