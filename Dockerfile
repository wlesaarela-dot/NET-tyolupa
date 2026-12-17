# TYÖLUPA – kontti Cloud Runiin (toimii myös paikallisesti ilman Litestreamia)
# Litestream varmuuskopioi SQLite-tietokannan jatkuvasti Cloud Storageen
FROM litestream/litestream:0.5.17 AS litestream

FROM node:22-alpine
COPY --from=litestream /usr/local/bin/litestream /usr/local/bin/litestream

WORKDIR /app
COPY package*.json ./
RUN npm ci --omit=dev && npm cache clean --force
COPY server ./server
COPY public ./public
COPY deploy/litestream.yml /etc/litestream.yml
COPY deploy/entrypoint.sh /entrypoint.sh
RUN chmod +x /entrypoint.sh && mkdir -p /data/uploads && chown -R node:node /data

ENV NODE_ENV=production DATA_DIR=/data PORT=8080
EXPOSE 8080
USER node
ENTRYPOINT ["/entrypoint.sh"]
