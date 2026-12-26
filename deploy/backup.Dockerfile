FROM postgres:17-alpine
RUN apk add --no-cache age && mkdir -p /backups && chown postgres:postgres /backups
COPY --chmod=0555 backup.sh /usr/local/bin/backup
USER postgres
ENTRYPOINT ["/usr/local/bin/backup"]
